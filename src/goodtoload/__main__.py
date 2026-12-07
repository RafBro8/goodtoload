"""python -m goodtoload: the same as the goodtoload command.

Useful where a security policy blocks the goodtoload.exe that pip writes,
since python itself is allowed to run. The website's database command uses it.
"""

from goodtoload.cli import main

raise SystemExit(main())
