"""Restrict the synthetic Linux parser check and all descendants to local IO."""
import errno
import os
import socket
import seccomp

if os.geteuid() == 0:
    raise RuntimeError("Run as an unprivileged user")

policy = seccomp.SyscallFilter(defaction=seccomp.ALLOW)
for syscall in ("socket", "connect"):
    policy.add_rule(seccomp.ERRNO(errno.EPERM), syscall)
policy.load()

# Opening a socket requires no network traffic. Fail closed if creation succeeds.
for family in (socket.AF_INET, socket.AF_INET6):
    try:
        socket.socket(family, socket.SOCK_STREAM)
    except PermissionError as error:
        if error.errno != errno.EPERM:
            raise
    else:
        raise RuntimeError("Socket restriction did not take effect")

os.execl("/usr/local/bin/node", "node", "/probe/scripts/office-beleg-linux-probe.mjs")
