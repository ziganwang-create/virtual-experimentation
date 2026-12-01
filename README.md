# Virtual experimentation: asset-market platform and replication code

Code for the paper "Which Assets Bubble More? A Virtual Experimentation Approach" (Zigan Wang).

## What is here

| Folder | Content |
|---|---|
| `platform/` | The virtual trading platform used for the paper: a browser-based continuous double auction with six asset environments and three agent architectures (Plan I formula-defined, Plan II and Plan III LLM-driven). Open `platform/index.html` in a browser to run it. |
| `replication/` | Headless runner that drives the same engine files from Node, so that every cell of the paper's tables can be repeated over many seeded sessions. Added in December 2026. |
| `results/` | Output of the replication runs (one CSV row per session and round) and the scripts that turn them into the paper's tables and figures. |

## Where the platform code comes from

`platform/` is a copy of the public repository <https://github.com/Mon-ius/assets> at commit `604ef12` (22 April 2026), with its full commit history. The code was written by Monius. It was served at <https://assets.m0nius.com>, and the slides of April and May 2026 link to it through `www.wangzigan.com/research/assetbubble`. The copy was taken on 2 December 2026, when that redirect no longer worked and no copy of the code was held on this account.

The original repository carries no licence file. This repository is private for that reason; it should be made public only after the author of the platform code agrees to a licence.

Nothing under `platform/` has been edited. `platform/CNAME` and `platform/.github/` are inactive in this location and are kept only so that the copy matches the source.

## Reproducing the paper's numbers

See `replication/README.md`.
