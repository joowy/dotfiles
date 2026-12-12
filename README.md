# joey's dotfiles

Personal dotfiles and machine setup, driven by [mise](https://mise.jdx.dev).
This repository **is** the global mise config: `mise bootstrap --adopt` clones
it to `~/.config/mise` on every machine.

- `config.toml` — global mise config: `[tools]`, `[bootstrap.packages]`,
  `[bootstrap.repos]`, and the `[dotfile_groups.home]` group that deploys the
  checkout into `$HOME`.
- `config.workstation.toml` — desktop applications, in every profile.
- `config.desktop.toml` — desktop PC hardware (OpenRGB, LACT GPU config), deployed
  from `desktop/`.
- `config.laptop.toml` — laptop (ThinkPad) overlay, deployed from `laptop/`.
- `config.wsl2.toml` — WSL2 overlay, empty until that machine exists.
- `miserc.toml` — tracked default environment selection (`workstation`) and the
  `desktop` and `laptop` sets.
- `tasks/bootstrap` — the `bootstrap` task that runs installers mise cannot
  express declaratively.
- Everything else is a dotfile, deployed at the same path under `$HOME`.

## New machine

```bash
sudo pacman -S --needed mise git github-cli
gh auth login && gh auth setup-git   # the vault repository is private
mise bootstrap --adopt 'joowy/dotfiles?ref=main'
```

Adoption clones this repository into `~/.config/mise` and then runs bootstrap
in its fixed order: packages, repositories, dotfiles, login shell, tools, then
the `bootstrap` task. Preview it first with `--dry-run`.

The repositories step clones the vault to `~/obsidian` and
`meal-prep-planner` to `~/repos/`. The vault must exist before the
`bootstrap` task, because the private guard installer refuses to run without
it. Do not run pi or capture a note before then: anything that writes to
`~/obsidian/raw/` creates `~/obsidian`, and the clone then fails.

After bootstrap, finish the vault by hand:

```bash
cd ~/obsidian
mise trust mise.toml
uv sync          # builds .venv, installs meal-prep-planner
```

Then open Obsidian and pick "Open folder as vault" on `~/obsidian`.

## Refresh a machine

Run `reposync` first. A repository with uncommitted changes, which the vault
usually has, stops the whole repositories step.

```bash
reposync                    # commit and push the vault and other repos
mise bootstrap --update     # fast-forward the checkout, then apply
mise bootstrap status       # what still differs from the config
mise bootstrap plan         # resource-level changes
```

`--update` only fast-forwards. Commit and pull inside `~/.config/mise` like any
other checkout.

## Dotfiles

The `home` group deploys every file in the git index at the same path under
`$HOME`. Run these from `~/.config/mise`:

```bash
mise dot status     # deployed, orphaned, and differing files
mise dot diff       # what apply would change
mise dot apply      # deploy
```

Modes:

- One symlink per file (`symlink-each`), relative, so the checkout can move with
  `$HOME`.
- `~/bin`, `~/images`, and `~/wallpapers` are whole-tree links.
- `~/.config/obsidian-private-guard/config.json` is rendered from
  `config.json.tera` because JSON cannot expand `$HOME`.

`manifest = "git"` means only committed files deploy. A new file is deployed by
committing it in the checkout; `mise dot add` refuses to capture into a
git-manifest group. Generated state never enters the repository:

| Generated in place             | Written by             |
| ------------------------------ | ---------------------- |
| `~/.zfunc/_herdr`              | `herdr completion zsh` |
| `~/.agents/.skill-lock.json`   | the skills CLI         |
| `~/.config/kglobalshortcutsrc` | Plasma                 |
| `~/.config/plasma-welcomerc`   | Plasma                 |

## Working repositories between machines

Notes and practice work live in separate repositories, not in this checkout:

| Repository                       | Branch   | Hosted at                       |
| -------------------------------- | -------- | ------------------------------- |
| `~/obsidian`                     | `main`   | `joowy/Obsidian` (private)      |
| `~/repos/LeetCode`               | `master` | `joowy/LeetCode`                |
| `~/repos/leetcode-visualization` | `main`   | `joowy/leetcode-visualization`  |

`reposync` is the whole round trip for all of them. Run it when you sit down
at a machine and again when you leave it. Per repository it shows the diff,
asks, then commits pending work, fetches, rebases onto the remote with
`--autostash`, and pushes. It reports every step and exits non-zero if any
repository needs a human. `reposync status`, `reposync --yes`, and
`reposync --dry-run` work on every repository at once, each into its own buffer,
then print the reports in list order when the batch finishes. The interactive
run stays serial, since the questions need the one terminal.

```bash
reposync              # show the diff, ask, then commit, pull, push
reposync --yes        # the same with no questions, for scripts
reposync status       # branch, uncommitted count, behind, ahead
reposync --dry-run    # print the plan, change nothing
```

Before committing, `reposync` prints `git status --short` and the full diff for
the repository, then waits for one of `d` (print the diff again), `y` (sync
it), `n` (skip it), or `q` (stop). Nothing is committed, pulled, or pushed
unless you answer `y`. `reposync --yes` skips the question entirely.

Without a terminal and without `--yes`, `reposync` refuses to run and points
you at `reposync --yes`, `reposync status`, or `reposync --dry-run`.

The diff renders through `delta` when it is installed, with plain `git diff` as
the fallback. Short diffs print inline; long ones open in `less`, where `n` and
`N` jump between files and `q` returns to the question. Inside that pager `n`
navigates rather than skipping the repository.

`bin/reposync` is a three-line wrapper that runs `tasks/reposync` directly, so
`~/bin` on `PATH` provides the command and its arguments. `mise run reposync`
also works, but mise's own parser intercepts `--help`, so use `reposync` for
the rest. `.zfunc/_reposync` completes the argument and the flags, and loads
because `~/.zfunc` is already on `fpath`.

To add a repository, extend `DEFAULT_REPOSITORIES` in
`tasks/reposync`, or set a colon-separated `REPOSYNC_REPOSITORIES` for a one-off
run. Commit messages read `reposync from laptop 2026-11-08 21:40`; the machine
label comes from battery presence, and `REPOSYNC_MACHINE_NAME` overrides it.

One catch: `obsidian-private-guard` mounts the vault read-only and hides its
`.git` inside a pi session, so `reposync` reports the vault as read-only when
you run it from pi. Run it from a normal terminal.

## Per-machine settings

`miserc.toml` selects the `workstation` environment, which loads
`config.workstation.toml`. A machine that wants something else creates
`~/.config/mise/miserc.local.toml` (untracked, gitignored):

```toml
# Desktop PC: workstation + config.desktop.toml
env = ["desktop"]
```

```toml
# Laptop: workstation + config.laptop.toml
env = ["laptop"]
```

```toml
# WSL2 machine
env = ["wsl2"]
```

Set a new laptop with `env = ["laptop"]`, then run `mise dot diff` and
`mise dot apply`. Do not put `MISE_ENV` in a shell file: it overrides
`miserc.local.toml`.

`miserc.local.toml` sits at the checkout root, so the `home` group excludes it
and it never deploys to `$HOME`.

## What the bootstrap task does

`mise run bootstrap` runs after packages, repositories, and dotfiles, and is
safe to repeat:

1. Oh My Zsh with `--keep-zshrc`, then the p10k theme and the custom plugin
   clones. The flag matters: dotfiles are already in place, so the installer
   must not overwrite `~/.zshrc`.
2. `herdr` from herdr.dev, its plugins, the local `herdr-nvim` build, and the
   zsh completion.
3. Pi, then `~/repos/pi-private-folder-guard/install.sh`, which wraps every
   `pi` launch in a bubblewrap namespace that hides the private folders of the
   Obsidian vault.
4. The Neovim plugin sync (`nvim --headless "+Lazy! sync" +qa`).
5. `mise prune`, which removes tool versions nothing selects.

Steps that stay manual because no package manager covers them:

- **Vulkan SDK**: download from <https://vulkan.lunarg.com/> and extract to
  `~/vulkan/1.4.341.1/x86_64`. `.zshrc` points `VULKAN_SDK` there.
- **Homebrew**: `/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"`.
  `.zshrc` sources `brew shellenv` when it exists.

## Language toolchains

mise owns `node`, `python`, `rust`, `uv`, `@angular/cli`,
and `tuicr` from `[tools]`. Do not install `nodejs`,
`npm`, `python`, `rustup`, or `uv` from pacman.

```bash
mise install --locked    # install from the committed mise.lock
mise lock --global       # refresh the lockfile after a tool change
mise prune               # drop versions nothing selects
```

`~/.zshenv` puts the mise shims first on `PATH`, so GUI-launched applications
resolve the same tool versions as the terminal.

## Post-setup checks

- `echo $SHELL` shows `/bin/zsh`
- `mise bootstrap status` shows no drift
- `nvim` opens with LazyVim
- `herdr plugin list` shows `herdr-splits` and `chmarax.herdr-nvim`, and
  `~/repos/herdr-nvim/bin/herdr-nvim` exists
- `colima status` shows it running (desktop machines only)

## Docker

`.config/colima/default/colima.yaml` is deployed: 4 CPU, 8 GiB RAM, 100 GiB
disk, qemu, docker. `bin/pi-docker` auto-starts the daemon (up to 90 seconds)
and defaults to `~/repos/docker-images/Dockerfile.pi`, which
`[bootstrap.repos]` clones.

On WSL2, nested virtualization usually fails under colima. Use the host Docker
daemon instead; the nvim config already detects WSL and installs the `clip.exe`
clipboard provider.

## Ghostty

`.config/ghostty/config.ghostty` is deployed and launches plain `zsh`. Run
`herdr` yourself.

## KDE dynamic wallpaper

`wallpapers/lakeside-dynamic` is deployed through the whole-tree link:

```
wallpapers/lakeside-dynamic/
├── metadata.json
└── contents/
    ├── images/3840x2160.jpg       # day
    └── images_dark/3840x2160.jpg  # night
```

The KDE wallpaper and layout state (`kdynamicwallpaperrc`,
`plasma-org.kde.plasma.desktop-appletsrc`) is tracked and linked, with absolute
paths on purpose. The panel layout differs per machine, so
`plasma-org.kde.plasma.desktop-appletsrc` and `plasmashellrc` each have one copy
in `desktop/.config/` and one in `laptop/.config/`. A wallpaper or panel change made in the GUI shows up as a git
diff: commit it or revert it.

## Rollback

mise keeps a link ledger in `~/.local/state/mise`. To undo a deployment,
`mise dot unapply` the entries listed by `mise dot status`. A full return to the
previous stow-based setup needs the archived `~/repos/dotfiles` checkout and its
`stow .` run.

## History

This repository used GNU Stow and a README-as-installer until mise 2026.11
gained `[dotfiles]`, `[dotfile_groups]`, and `[bootstrap]`.
