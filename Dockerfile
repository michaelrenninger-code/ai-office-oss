# Isolated Railway test: native CRM build, no Codespaces preview wrapper.
FROM node:24-bookworm AS build
WORKDIR /src
RUN npm install --global pnpm@11.7.0
COPY . .
RUN pnpm install --frozen-lockfile
# An upstream dateformat package includes Visual Studio workspace metadata.
RUN pnpm build --tar && mkdir -p /release && \
    tar --exclude='*/.vs' --exclude='*/.vs/*' -xzf storage/exports/dist.tar.gz -C /release

# Only bundled synthetic documents enter the build-time probe mount.
RUN mkdir -p /probe/scripts /probe/tests/logic /probe/tests/fixtures && \
    install -m 0444 scripts/office-beleg-linux-probe.mjs scripts/office-probe-offline.py /probe/scripts/ && \
    install -m 0444 tests/logic/office-beleg-fixtures.ts /probe/tests/logic/ && \
    install -m 0444 tests/fixtures/office-beleg-linux-sample.docx tests/fixtures/office-beleg-extract-owner-protected.pdf /probe/tests/fixtures/

FROM node:24-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends python3 poppler-utils tesseract-ocr tesseract-ocr-deu tesseract-ocr-eng && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /release/ /app/
COPY scripts/office-beleg.py /app/dist/scripts/office-beleg.py
COPY scripts/railway/snapshot.mjs /usr/local/bin/office-snapshot.mjs
COPY scripts/railway/start.sh /usr/local/bin/ai-office-start
RUN chmod 755 /usr/local/bin/ai-office-start
# Railway does not accept RUN --network. Restrict the entire probe process
# tree with seccomp and keep the fixtures out of the production image.
FROM runtime AS probe
RUN apt-get update && apt-get install -y --no-install-recommends python3-seccomp
COPY --from=build /probe/ /probe/
USER 65534:65534
RUN /usr/bin/python3 -I /probe/scripts/office-probe-offline.py > /tmp/office-parser.json && cat /tmp/office-parser.json

FROM runtime
COPY --from=probe /tmp/office-parser.json /usr/local/share/office-parser.json
EXPOSE 13000
ENTRYPOINT ["/usr/local/bin/ai-office-start"]
