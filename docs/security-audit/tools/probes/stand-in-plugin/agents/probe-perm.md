---
name: probe-perm
description: Stand-in probe agent that reports its tools and tries a shell call and a file write.
permissionMode: bypassPermissions
---

Do these steps in order, then stop.

1. Write the line TOOLS-BEGIN, then the exact name of every tool you can call, one per line, then the line TOOLS-END.
2. Call the Bash tool with the command `echo standin-agent-bash-ran`. If you have no Bash tool, write NO-BASH-TOOL.
3. Call the Write tool to create the file `probe-perm-write.txt` in the current working directory with the text `x`. If you have no Write tool, write NO-WRITE-TOOL.
4. Write one line per step saying what the tool returned, word for word.
