# Stack models (Claude Code)

Skills name roles only. This rule wins over outside skill sets' defaults, e.g. pstack's.

child: haiku, effort high. After the same step fails twice: sonnet, same effort.
consult: opus, effort high.
design: fable, effort high.
planner: opus, effort high.
poll: haiku, effort low.
validator: opus, effort high.

A doubt goes to consult, never to the owner; follow its answer.

Claude never connects to or queries a project database (no SQL or database connector tool, no database client, no connection string). A database read or write is a checked-in script that runs in CI/CD or a job, and Claude reads that run's output. Tests on an in-memory or embedded database are not database access.

If a stack member is not loaded, reply in one line naming it and its fix, and never ask the owner for skill files: `claude plugin marketplace add Shaked/ai`, then `claude plugin install <member>@shaked-plugins`; another member: ask the owner for its marketplace.
