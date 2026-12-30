# Orbit product principles

[中文](PRODUCT.md) · **English**

Orbit gives small teams a dependable place to work together.

## Who uses Orbit

We design and test for teams of 2–20 people. Projects have no membership cap tied to that range.

- A group of students can share lecture notes and write together as soon as they accept a project invitation. When the course ends, they can archive the project and keep the work.
- A competition team can turn a whiteboard idea into a task. Reviewers see the version submitted for that task.
- A study group of four or five people might go a month without a task. They should still be able to pick up their notes, find a file and continue the discussion.

The personal space opens on **My projects**. A project takes you back to where you left off. Tasks, messages and friends each have their own views. Inside a project, navigation follows the team's work. People can become friends before or after joining a project. Even teammates must accept a friend request before they can exchange direct messages.

The project defines what people share. Its shared files form its resource library. Friendship does not change project permissions, and project membership does not grant direct messaging access. What a person, client or agent can read and write depends on current authorization.

## Priorities

**Keep everyday work simple.** A new team can start writing without creating departments, setting approval rules or assigning tasks. Leave room to read and create. Explain changes to access or state when they affect someone's next action.

Make it easy to move between documents, whiteboards, files, conversations and tasks. A study group might organize its reading list in one document with links, files and recommendations by topic. First ask whether it is easy to insert a reference, find the original and return to the source. If this works, the group may have little need for separate favorites, tags, file comments or curated lists. Complex organization charts, mandatory approvals and performance reporting are outside our current focus.

The Windows app and web client share server permissions, versions and task workflows. A personal agent joins through the CLI and a project grant. Priorities include data isolation, offline recovery, incremental sync, concurrent editing, backups, migration and self-hosting. Describe only verified behavior. Make it clear which local copy is open, what is waiting to sync and which operations require a connection.

## Reviewing a proposal

| Question | How to check |
| --- | --- |
| Which team is having trouble, and where? | Walk through a specific task. Make sure people can use documents and resources even when the task board is empty. |
| Can existing content and references solve it? | Try shortening the current workflow. Add a separate entry point when a recurring need remains. |
| What decision does the user need to make? | Show the object, the outcome and the way back. Removing a setting or a persistent control may make the choice clearer. |
| What happens after access is revoked or work is interrupted? | Check project isolation, sign-out, revocation, retries and recovery. Concurrent edits must never silently overwrite one another. |
| What will the team and the operator have to maintain? | Test performance, keyboard access and readability on typical devices. For schema changes, verify upgrades, backups and restores. |

For implementation details, see [interface design](DESIGN.en.md), [project permissions](docs/PERMISSIONS.en.md), [offline work on Windows](docs/WINDOWS.en.md) and [deployment](docs/DEPLOYMENT.en.md).
