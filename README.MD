# AI OFFICE

**An intelligent, self-hostable business workspace where specialist AI agents, workflows and automatic configuration work together on a shared NocoBase 3 data foundation.**

AI OFFICE aims to make the power of an intelligent, integrated office accessible without requiring users to assemble multiple disconnected subscription products or learn software development. Built on the NocoBase 3 relational data model and NocoCRM, it starts from a real business application. CRM is one part of the workspace, not its defining innovation: the goal is to orchestrate whole business processes across records, communications, planning, automation and AI-assisted work.

## What makes AI OFFICE different

The project's defining goal is to make the application adapt to the way people work, rather than asking them to adapt their work to the software. The following capabilities are explicit development objectives, not a claim that every capability is complete today.

### Automatic configuration mode

A guided automatic mode is intended to let non-technical users describe an outcome in everyday language. A configuration agent should translate that intent into a proposed work profile, relevant data fields, views, rules, workflows, specialist assistants and permission boundaries. Users should be able to confirm understandable choices instead of writing code or configuring technical components manually. The system should validate proposals, show resulting changes, and support controlled activation and revision. It should never silently broaden permissions or connect accounts.

### Integrated developer agent

The planned developer agent is a configuration and implementation partner within AI OFFICE. It should understand the application model and existing configurations, identify gaps, propose reusable solutions, validate dependencies and interact with authorized application configuration interfaces. The goal is to create and maintain coherent business processes through structured user decisions, while keeping technical complexity out of everyday use. Changes affecting security, data structure or external systems must remain reviewable and explicitly authorized.

### Workflows, automations and specialist agents

AI OFFICE aims to distinguish three complementary ways of working:

- **Deterministic automation:** predictable events, conditions and actions for recurring work, without unnecessary model calls.
- **AI-assisted workflows:** multi-step processes in which specialist agents can interpret documents, classify information, prepare proposals or make context-aware recommendations within assigned permissions.
- **Specialist conversations:** task-focused AI assistants with relevant business context, instructions and tools, designed to turn conversations into reviewed, actionable work.

Each mechanism should operate on the same structured, relational NocoBase 3 data foundation, so a workflow can link records and use authorized context across business modules instead of scattering information across disconnected AI chats. These mechanisms should share one consistent record model, profile-aware access controls, reusable configuration, execution history and clear approval boundaries. The target is automation that can be inspected, maintained, tested, paused and corrected by the people who depend on it.

### One shared office, not disconnected tools

The required project scope includes:

- Company and contact records, prospecting, sales opportunities and activity history, with authorized sharing across work profiles.
- Tasks, calendar, reminders, correspondence, email, messaging, document organization and linked records.
- Profile-specific configuration, configurable fields, knowledge organization, reporting, dashboards and calculations.
- Guided configuration, reusable workflows, deterministic automation and specialist agents across business modules.
- Clear navigation, role-based access, explicit approvals, provenance, execution visibility and privacy boundaries.
- Self-hosted installation, meaningful synthetic demonstrations, reproducible tests and maintainable documentation.

For example, the intended sales workflow can move from company research to contact organization, an AI-prepared correspondence draft, reviewed follow-up tasks and reporting. A document workflow can classify an incoming document, link it to an authorized record and propose a task or reminder. Neither example requires unrestricted agent access or automatic external communications.

## Optional AI and direct API usage

AI OFFICE is designed to work without mandatory AI usage. Users should be able to configure supported model providers with their own credentials, including OpenAI API keys, and select suitable models according to the task. Users of the OpenAI API pay OpenAI directly under their applicable API pricing. The project aims to enable recurring, practical AI usage in business processes — for example, document interpretation, context-aware task preparation, correspondence assistance and workflow steps. Choosing OpenAI for those model calls can generate direct metered API usage paid to OpenAI, while deterministic steps avoid unnecessary token consumption. Provider choice, secure credential handling, permissions and spending controls remain central. It does not bundle API usage or promise free tokens.

## Why this matters to the open development ecosystem

The project aims to provide an inspectable and adaptable reference for integrating business records, deterministic automation and AI-assisted work in one application. A reusable foundation, documented interfaces, fictional test scenarios and clear implementation boundaries can help small teams and contributors build on shared work rather than reinventing the same integrations. The project is early in its public journey; no public adoption or usage figures are claimed.

## Development and maintenance roadmap

The current application snapshot is the starting point, not the finished product. The required work is to:

1. Establish a reproducible installation and release baseline with synthetic data, documented dependencies and applicable distribution rights.
2. Validate the existing business modules and profile-aware record boundaries.
3. Consolidate guided configuration, the integrated developer agent and the three automation modes into a coherent, testable user experience.
4. Extend and verify the interconnected office workflows, with explicit confirmation and cost controls for consequential actions.
5. Maintain automated tests, dependency updates, issue triage, pull request review, release notes, security fixes and contributor documentation.

Codex is intended to support the ongoing implementation, focused code reviews, regression tests, issue investigation, dependency maintenance and release preparation. The aim is sustained, transparent maintenance rather than a one-off demonstration.

## Current verification and privacy

This early development snapshot was prepared from actual application development. Pinned dependencies installed successfully from an isolated offline cache, TypeScript checking passed, and selected synthetic demo-data, email and messaging tests passed. A full distributable package has not yet been verified; the packaging step requires dependencies unavailable in the offline cache. Further release validation remains necessary.

Examples are intended to be fictional and sample attachments have been regenerated using synthetic information. No prior database, real correspondence, personal credentials, live deployment settings or private Git history should be included. Use a newly initialized isolated database and explicitly synthetic examples for validation. Do not rely on the current candidate for sensitive or production data.

## Local setup

Requirements: Node.js 24 and pnpm 11.7.0. Use a fresh, isolated directory and database. Install pinned dependencies with `pnpm install --frozen-lockfile`. Review `config.example.yml` and configure new local authentication credentials and storage before starting the application. Do not connect real mailboxes or models until a suitable testing and permission policy is in place. Start with `pnpm dev` only after reviewing the isolated configuration and use the local URL printed by the CLI.

## License and credits

AI OFFICE is an independent adaptation of NocoBase 3 and NocoCRM. Their upstream notices, original license agreement and required interface attribution are retained. The source distribution retains the original upstream license and supplementary terms; third-party dependencies retain their respective licenses. Written clarification regarding potentially overlapping capabilities has been requested from NocoBase. See `LICENSE.txt` and `NOTICE-AI-OFFICE.md`.

**Development status: early source snapshot. Some capabilities are planned, and full production-package verification is pending.**
