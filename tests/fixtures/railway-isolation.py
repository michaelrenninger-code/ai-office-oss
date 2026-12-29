"""Run a synthetic app child with kernel network denial before loading Node."""
import ctypes
import errno
import json
import os
import subprocess
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts/railway/backup"))
from verify import verified_restore


def deny_linux_sockets():
    # A seccomp filter needs neither a privileged container nor user namespaces.
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(38, 1, 0, 0, 0) != 0:  # PR_SET_NO_NEW_PRIVS
        raise OSError(ctypes.get_errno(), "Cannot disable privilege elevation")
    seccomp = ctypes.CDLL("libseccomp.so.2")
    seccomp.seccomp_init.argtypes = [ctypes.c_uint32]
    seccomp.seccomp_init.restype = ctypes.c_void_p
    seccomp.seccomp_rule_add.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int,
                                        ctypes.c_uint]
    seccomp.seccomp_syscall_resolve_name.argtypes = [ctypes.c_char_p]
    seccomp.seccomp_load.argtypes = [ctypes.c_void_p]
    seccomp.seccomp_release.argtypes = [ctypes.c_void_p]
    context = seccomp.seccomp_init(0x7fff0000)  # SCMP_ACT_ALLOW
    if not context:
        raise RuntimeError("Cannot initialize seccomp")
    try:
        # socketcall is used on architectures with multiplexed socket syscalls.
        for name in (b"socket", b"connect", b"bind", b"listen", b"socketcall",
                     b"io_uring_setup"):
            number = seccomp.seccomp_syscall_resolve_name(name)
            if number < 0:
                continue
            if seccomp.seccomp_rule_add(context, 0x00050000 | errno.EPERM, number, 0) != 0:
                raise RuntimeError("Cannot install seccomp rule for " + name.decode())
        if seccomp.seccomp_load(context) != 0:
            raise RuntimeError("Cannot load seccomp filter")
    finally:
        seccomp.seccomp_release(context)


def run_isolated(root, node, fixture, phase, revision):
    # No inherited credentials, application overrides, proxies or dotenv.
    env = {"NOCOBASE_DEV_ISOLATED": "true", "NODE_ENV": "test", "APP_SAMPLE_DATA": "false",
           "NOCOBASE_DEMO_MODE": "false", "OFFICE_SAMPLE_ROUND": "0",
           "OFFICE_ACQUISITION_IMPORT": "0", "TMPDIR": str(root)}
    command = [node, "--import", "tsx", fixture, phase, str(root), revision]
    if sys.platform == "darwin":
        writable = "(subpath " + json.dumps(str(root.resolve()), ensure_ascii=False) + ")"
        profile = "(version 1) (allow default) (deny network*) (deny file-write*) "
        command = ["/usr/bin/sandbox-exec", "-p",
                   profile + "(allow file-write* " + writable + ")", *command]
    elif sys.platform == "linux":
        deny_linux_sockets()
    else:
        raise RuntimeError("Railway restore rehearsal requires a supported OS sandbox")
    for _ in range(2 if phase == "restore" else 1):
        result = subprocess.run(command, env=env, check=False, timeout=40)
        if result.returncode:
            return result.returncode if result.returncode > 0 else 128 - result.returncode
    return 0


if __name__ == "__main__":
    node, fixture, phase, directory, revision = sys.argv[1:]
    directory = Path(directory).resolve()
    if phase == "seed":
        sys.exit(run_isolated(directory, node, fixture, phase, revision))
    if phase != "restore":
        raise ValueError("Unknown rehearsal phase")
    with verified_restore(directory) as (root, _):
        sys.exit(run_isolated(root, node, fixture, phase, revision))
