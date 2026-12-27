# The investigation belongs to the analyst

Drost Studio is a local-first desktop workspace for cybersecurity agents. Someone should be able to open an investigation, change the agent doing the analysis, and still know exactly what each conclusion was based on.

## The problem

A coding project often starts with a folder. A security project may start with a service, an appliance record, a time window of logs, or several of those together. An agent’s chat history is a poor place to keep the only copy of that evidence. A connection is not an agent, and a new agent should not mean a new project.

## A useful first five minutes

An analyst opens Atlas and asks why the portal sign-in counts differ. Studio displays the selected events, the question, and the first draft in one thread. The analyst asks for a second opinion. A different runtime uses the same profile and event snapshot. The analyst compares two answers without wondering if the data changed between them.

## Who can participate

- Practitioners keep project context and review evidence without adopting a particular vendor’s runtime. No repository or hosted Studio account should be required for local review.
- Domain experts publish versioned profiles: instructions, expected inputs, output formats and examples. They need not write an agent engine.
- Runtime developers implement the public integration contract. Connector authors translate approved data sources into documented views.

## Product commitments

Ship a first-party agent based on Agent Core Rust with independently versioned Red and Blue profiles. Support independently built agents. Portability across compatible runtimes is required for first-party profiles too. The private TypeScript Drost product stays outside the distribution; Drost Edge is a reference, not a drop-in bundle.

## What would prove it?

One unchanged profile, two independent implementations, one frozen input and two attributable drafts. An analyst can inspect the case even after removing either agent. This is a future acceptance test. The desktop preview demonstrates the interaction with invented records only.
