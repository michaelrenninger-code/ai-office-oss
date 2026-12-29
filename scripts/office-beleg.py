"""One bounded, stdin-only parser invocation. No archive member is written."""
import io
import json
import os
import re
import resource
import selectors
import subprocess
import sys
import zipfile
import zlib
from xml.etree import ElementTree as ET

MAX_PAGES = 20
MAX_TEXT = 64000
MAX_UNPACKED = 8 * 1024 * 1024


class Review(Exception):
    def __init__(self, reason="invalid", pages=None):
        self.result = dict(status="review", reason=reason, pages=pages or [1])


def require(condition, reason="invalid"):
    if not condition:
        raise Review(reason)


def limit(kind, value):
    resource.setrlimit(kind, (value, value))


def run(tool, *args, source=None, binary=False):
    # The Node parent enforces the wall deadline on the whole process group.
    # Bound stderr as well as stdout while the parser is running.
    with subprocess.Popen([tool, *args], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE) as child, selectors.DefaultSelector() as streams:
        streams.register(child.stdin, selectors.EVENT_WRITE)
        streams.register(child.stdout, selectors.EVENT_READ)
        streams.register(child.stderr, selectors.EVENT_READ)
        pending = memoryview(data if source is None else source)
        out, err = bytearray(), bytearray()
        try:
            while streams.get_map():
                for key, _ in streams.select():
                    pipe = key.fileobj
                    if pipe is child.stdin:
                        try:
                            pending = pending[os.write(key.fd, pending[:512]):]
                        except BrokenPipeError:
                            pending = b""
                        if not pending:
                            streams.unregister(pipe)
                            pipe.close()
                    else:
                        block = os.read(key.fd, 8192)
                        if not block:
                            streams.unregister(pipe)
                            continue
                        target = out if pipe is child.stdout else err
                        target.extend(block)
                        ceiling = MAX_UNPACKED if binary and target is out else MAX_TEXT
                        require(len(target) <= ceiling, "limit")
            require(b"password" not in err.lower(), "protected")
            require(child.wait() == 0 and not err.strip())
            return out if binary else out.decode("utf-8")
        finally:
            if child.poll() is None:
                child.kill()


def review_pdf(count, scans):
    # Render the visible page, including any text overlaid on scanned images.
    # No temporary files and no text layer substituted for unreadable pixels.
    pages = []
    remaining = MAX_TEXT - count + 1
    for number in range(1, count + 1):
        try:
            pixels = run("pdftoppm", "-singlefile", "-f", str(number), "-l", str(number),
                         "-scale-to", "2400", "-gray", "-", binary=True)
            require(pixels.startswith(b"P5\n"))
            text = run("tesseract", "stdin", "stdout", "-l", "deu+eng", "--psm", "6",
                       source=pixels).strip()
            require("\f" not in text, "structure")
            remaining -= len(text.encode())
            require(remaining >= 0, "limit")
            pages.append(text)
        except Review as error:
            raise Review(error.result["reason"], [number]) from error
    return dict(status="review", reason="scan", pages=scans, preview="\f".join(pages))


def pdf():
    require(data.startswith(b"%PDF-"), "type")
    require(data.rstrip().endswith(b"%%EOF"))
    info = run("pdfinfo", "-f", "1", "-l", str(MAX_PAGES + 1), "-")
    counts = re.findall(r"^Pages:\s+(\d+)$", info, re.M)
    require(len(counts) == 1)
    require(re.findall(r"^Form: +(.+)$", info, re.M) == ["none"], "unsupported")
    require(re.findall(r"^JavaScript: +(.+)$", info, re.M) == ["no"], "unsupported")
    count = int(counts[0])
    require(0 < count <= MAX_PAGES, "limit")
    require(re.findall(r"^Encrypted:\s+(\w+)", info, re.M) == ["no"], "protected")
    rotations = re.findall(r"^Page +(\d+) rot: +(-?\d+)$", info, re.M)
    require([int(i) for i, _ in rotations] == list(range(1, count + 1)))
    rotated = [int(i) for i, angle in rotations if int(angle)]
    if rotated:
        raise Review("rotated", rotated)
    images = run("pdfimages", "-list", "-").splitlines()
    require(len(images) >= 2)
    if images[2:]:
        scans = sorted({int(row.split()[0]) for row in images[2:]})
        require(all(1 <= i <= count for i in scans))
        if sys.argv[1] == "pdf-preview":
            return review_pdf(count, scans)
        raise Review("scan", scans)

    def text_pages(mode):
        pages = run("pdftotext", mode, "-enc", "UTF-8", "-", "-").split("\f")
        require(pages.pop() == "" and len(pages) == count)
        return pages

    pages = text_pages("-layout")
    # Keep only rows whose token order and row boundaries are also present
    # in the content stream. Geometric reordering can change which row owns
    # a value when the file contains columns or misplaced text.
    def rows(pages):
        return [
            [re.sub(r"[ \t]+", " ", line.strip(" \t"))
             for line in page.split("\n") if line.strip(" \t")]
            for page in pages
        ]

    different = [
        i for i, (layout, raw) in enumerate(zip(rows(pages), rows(text_pages("-raw"))), 1)
        if layout != raw
    ]
    if different:
        raise Review("structure", different)

    # Poppler's HTML exporter omits invisible text unless explicitly enabled.
    # Require the same tokens in that projection as well.
    rendered = run("pdftohtml", "-xml", "-i", "-stdout", "-enc", "UTF-8", "-", "stdout")
    rendered = rendered.replace('<!DOCTYPE pdf2xml SYSTEM "pdf2xml.dtd">', '', 1)
    document = xml(rendered.encode())
    require(document.tag == "pdf2xml")
    visible = document.findall("page")
    require([page.get("number") for page in visible] ==
            [str(i) for i in range(1, count + 1)])
    different = []
    for i, (text, page) in enumerate(zip(pages, visible), 1):
        content = " ".join("".join(block.itertext()) for block in page.findall("text"))
        if re.findall(r"[^ \t\n]+", content) != re.findall(r"[^ \t\n]+", text):
            different.append(i)
    if different:
        raise Review("structure", different)
    return pages


W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
CT = "{http://schemas.openxmlformats.org/package/2006/content-types}"
REL = "{http://schemas.openxmlformats.org/package/2006/relationships}"
OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument"


def xml(content):
    # UTF-8 only. Disallow DTD/entity declarations before parsing.
    value = content.decode("utf-8-sig")
    require("\0" not in value and "<!" not in value)
    return ET.fromstring(value)


# Word can supply text or change its visibility through properties in a
# separate package part. The supported table form uses literal, visible text.
UNSUPPORTED_WORD = {W + tag for tag in (
    "vanish", "webHidden", "specVanish", "del", "ins", "moveFrom", "moveTo",
    "fldSimple", "instrText", "drawing", "object", "altChunk", "pict",
    "textDirection", "lastRenderedPageBreak", "pageBreakBefore", "sectPrChange",
    "cr", "sym", "fldChar", "sdt", "vMerge", "hMerge", "gridSpan", "gridBefore",
    "gridAfter", "cellMerge", "footnoteReference", "endnoteReference", "numPr",
    "bidi", "rtl", "framePr", "fitText", "hidden",
)}


def word_children(node, allowed):
    tags = {W + tag for tag in allowed}
    require(all(child.tag in tags for child in node), "unsupported")


def docx():
    require(not data.startswith(bytes.fromhex("d0cf11e0")), "protected")
    require(data.startswith(b"PK\x03\x04"), "type")
    parts = {}
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        require(len(entries) <= 128, "limit")
        require(sum(i.file_size for i in entries) <= MAX_UNPACKED, "limit")
        names = set()
        for item in entries:
            name = item.filename
            require(item.orig_filename == name and name.lower() not in names
                    and not name.startswith(("/", "\\")))
            names.add(name.lower())
            require(".." not in name.split("/") and "\\" not in name)
            require(not item.flag_bits & 1, "protected")
            require(item.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED))
            require(item.file_size <= 200 * max(1, item.compress_size), "limit")
            require(not name.lower().startswith("word/media/"), "scan")
            require(name.endswith((".xml", ".rels", "/")), "unsupported")
            content = archive.read(item)
            if name.endswith("/"):
                continue
            root = xml(content)
            require(not any(node.tag in UNSUPPORTED_WORD for node in root.iter()),
                    "unsupported")
            if name.endswith(".rels"):
                require(root.tag == REL + "Relationships")
                require(all(r.get("TargetMode", "Internal") == "Internal" for r in root))
            if name in ("[Content_Types].xml", "_rels/.rels", "word/document.xml"):
                parts[name] = root
            require(not name.startswith(("word/header", "word/footer")), "unsupported")
    require(len(parts) == 3, "type")
    types = parts["[Content_Types].xml"]
    require(types.tag == CT + "Types" and [
        p.get("ContentType") for p in types.findall(CT + "Override")
        if p.get("PartName") == "/word/document.xml"
    ] == ["application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"])
    require([r.get("Target", "").lstrip("/") for r in parts["_rels/.rels"]
             if r.tag == REL + "Relationship" and r.get("Type") == OFFICE] == ["word/document.xml"])
    document = parts["word/document.xml"]
    require(document.tag == W + "document" and len(document) == 1)
    body = document[0]
    require(body.tag == W + "body")
    for node in document.iter():
        require(node.tag == W + "t" or not (node.text or "").strip())
        require(not (node.tail or "").strip())

    def paragraph(p):
        word_children(p, ("pPr", "r"))
        tokens = []
        for run in p.findall(W + "r"):
            word_children(run, ("rPr", "t", "tab", "br"))
            for child in run:
                if child.tag == W + "t":
                    value = child.text or ""
                    require(not len(child) and all(ch == " " or not ch.isspace()
                                                   for ch in value), "structure")
                    consumed.add(child)
                    tokens.append(value)
                elif child.tag == W + "tab":
                    tokens.append(" ")
                elif child.tag == W + "br":
                    require(child.get(W + "type") == "page", "unsupported")
                    tokens.append("\f")
        value = "".join(tokens)
        require("\f" not in value or value.strip(" ") == "\f", "structure")
        return value

    sections = [[]]
    consumed = set()
    for element in body:
        if element.tag == W + "sectPr":
            continue
        if element.tag == W + "p":
            value = paragraph(element)
            if value.strip(" ") == "\f":
                require(len(sections) < MAX_PAGES, "limit")
                sections.append([])
            else:
                sections[-1].append(value)
            continue
        require(element.tag == W + "tbl", "unsupported")
        word_children(element, ("tblPr", "tblGrid", "tr"))
        rows = element.findall(W + "tr")
        require(rows, "structure")
        width = None
        for row in rows:
            word_children(row, ("trPr", "tc"))
            cells = []
            for cell in row.findall(W + "tc"):
                word_children(cell, ("tcPr", "p"))
                values = cell.findall(W + "p")
                require(len(values) == 1, "structure")
                value = paragraph(values[0]).strip(" \t")
                require(re.fullmatch(r"\S+", value))
                cells.append(value)
            # A table represents one layout. Keep positions as literal cells,
            # including leading zeroes, for verification in the domain reader.
            if width is None:
                width = len(cells)
                require(width in (3, 4, 7, 11), "structure")
                if width == 3:
                    require(len(rows) > 1 and tuple(v.casefold() for v in cells) in (
                        ("position", "artikel", "charge"),
                        ("position", "article", "batch"),
                    ), "structure")
                if width == 4:
                    require(sections[-1] and re.fullmatch(
                        r"(?:Positionen|Positions)\s*:", sections[-1][-1].strip(), re.I
                    ), "structure")
            require(len(cells) == width, "structure")
            sections[-1].append(" ".join(cells))
    require(consumed == set(document.iter(W + "t")), "unsupported")
    return ["\n".join(lines) for lines in sections]


def png():
    require(data.startswith(b"\x89PNG\r\n\x1a\n"), "type")
    offset = 8
    compressed = bytearray()
    while True:
        require(offset + 12 <= len(data))
        size = int.from_bytes(data[offset:offset+4], "big")
        chunk = data[offset+4:offset+8]
        end = offset + 8 + size
        require(end + 4 <= len(data))
        require(zlib.crc32(data[offset+4:end]) == int.from_bytes(data[end:end+4], "big"))
        content = data[offset+8:end]
        if offset == 8:
            require(chunk == b"IHDR" and size == 13)
            width = int.from_bytes(content[:4], "big")
            height = int.from_bytes(content[4:8], "big")
            require(0 < max(width, height) <= 8192 and 0 < width * height <= 12000000, "limit")
            channels = {0: 1, 2: 3, 6: 4}.get(content[9])
            require(channels and content[8] == 8 and content[10:] == bytes(3), "unsupported")
        elif chunk == b"IDAT":
            compressed.extend(content)
        elif chunk == b"IEND":
            require(size == 0 and end + 4 == len(data))
            break
        else:
            require(chunk in (b"pHYs", b"gAMA", b"sRGB", b"cHRM"), "unsupported")
        offset = end + 4
    stride = 1 + width * channels
    stream = zlib.decompressobj()
    raw = stream.decompress(compressed, stride * height + 1)
    require(stream.eof and not stream.unused_data and len(raw) == stride * height)
    require(max(raw[::stride]) <= 4)
    # OCR is a review aid only, even when every token looks valid.
    result = Review("scan").result
    try:
        text = run("tesseract", "stdin", "stdout", "-l", "eng", "--psm", "6").strip()
        if text:
            result["preview"] = text
    except (FileNotFoundError, Review, UnicodeDecodeError):
        # The validated image remains a scan even if OCR cannot assist review.
        pass
    return result


def main():
    if os.getuid() == 0:
        os.setgroups([])
        os.setgid(65534)
        os.setuid(65534)
    limit(resource.RLIMIT_CPU, 4)
    limit(resource.RLIMIT_FSIZE, 0)
    limit(resource.RLIMIT_CORE, 0)
    if sys.platform == "linux":
        limit(resource.RLIMIT_AS, 384 << 20)
    if sys.argv[1] == "png":
        return png()
    pages = {"pdf": pdf, "pdf-preview": pdf, "docx": docx}[sys.argv[1]]()
    if isinstance(pages, dict):
        return pages
    require(len(pages) <= MAX_PAGES and len("\f".join(pages).encode()) <= MAX_TEXT, "limit")
    empty = [i for i, page in enumerate(pages, 1) if not page.strip()]
    if empty:
        raise Review("empty", empty)
    return dict(status="text", pages=pages)


data = sys.stdin.buffer.read(512001)
try:
    require(0 < len(data) <= 512000, "limit")
    result = main()
except Review as error:
    result = error.result
except FileNotFoundError:
    result = Review("unavailable").result
except MemoryError:
    result = Review("limit").result
except Exception:
    result = Review().result
print(json.dumps(result, ensure_ascii=False))
