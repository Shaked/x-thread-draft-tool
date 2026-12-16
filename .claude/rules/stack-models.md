# Stack models (Claude Code)

Skills name roles only. This rule wins over outside skill sets' defaults, e.g. pstack's.

child: haiku, effort high. After the same step fails twice: sonnet, same effort.
consult: opus, effort high.
design: fable, effort high.
planner: opus, effort high.
poll: haiku, effort low.
validator: opus, effort high.

A doubt goes to consult, never to the owner; follow its answer.

If a stack member is not loaded, reply in one line naming it and its fix, and never ask the owner for skill files: `claude plugin marketplace add Shaked/ai`, then `claude plugin install <member>@shaked-plugins`; another member: ask the owner for its marketplace.
