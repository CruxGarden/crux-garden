# Working in Crux Garden

Read [the latest handoff](NEXT-AGENT-HANDOFF.md) and [roadmap](ROADMAP.md) before continuing work. Check the branch and working tree. Preserve unrelated changes, work on a feature branch and leave merges to Daniel unless he explicitly delegates one.

## Building Home

1. Start with [Home architecture and MVP](docs/projects/home/README.md) and [the platform decision](docs/adr/0101-home-platform.md). Target Qt 6 Quick with QML and C++ for the device console. The React workspace runs the WebGL Gyro reference.
2. For boot, hardware, deployments or recovery, read the [Crux Garden OS plan](docs/projects/os/README.md). Fedora bootc is a candidate pending a VM proof. Keep the graphical Home shell and owner command line distinct. The historical lab setup is discovery evidence.
3. For UI work, use [Botanical Plasma](docs/projects/home/design/README.md), the [screen inventory](docs/projects/home/design/screens.md) and [motion guide](docs/projects/home/design/motion.md). Mockups illustrate intent. Check the source before claiming a feature works.
4. Keep household access checks and AI Off enforcement in local services. Use isolated fixtures for tests. Never commit credentials, personal data, downloaded media, model weights, movies or animated previews.

## Cross-platform work

Use [Parity](tools/parity/README.md) to inspect shared requirements, choose a task and run fresh checks. Report planned gaps separately.

## Before handing off

- For the WebGL workspace, use the Node version in [.nvmrc](.nvmrc), then run `npm ci` and `npm run verify` at the root. For native Gyro, use the [CMake and CTest recipe](apps/gyro/native/README.md#run). These checks cover separate programs.
- For documentation, check relative links, referenced assets and `git diff --cached --check`. Record what ran and what remains unverified.
- Update [the roadmap](ROADMAP.md) and [handoff](NEXT-AGENT-HANDOFF.md) when work changes direction or status. Keep durable decisions in [architecture records](docs/adr/). Link to tracked files so the next checkout is sufficient.
