# Git plugin with a conflict resolver

A fork of [Vinzent03/obsidian-git](https://github.com/Vinzent03/obsidian-git)
2.44.0 that adds a conflict resolver. See
[Conflict resolution](docs/Conflict%20resolution.md).

It keeps the plugin ID `obsidian-git`, so it replaces the official plugin and
keeps its settings. The version is 2.99.0 so that Obsidian does not offer
upstream releases over it. Requires Obsidian 1.13.0 or later.

## Install

Obsidian must have community plugins enabled.

### Linux and Windows

Build with `pnpm install && pnpm run build`, then:

```sh
scripts/install.sh /path/to/vault
```

From WSL, a Windows vault is under `/mnt/c/...`. Or copy `main.js`,
`manifest.json` and `styles.css` into
`<vault>/.obsidian/plugins/obsidian-git/` by hand. Restart Obsidian.

### Android

With a GitHub release (see below): install the **BRAT** community plugin, choose
**Add beta plugin**, and enter `Noodlewitt/obsidian-git-merge`. This works on desktop
too, and picks up later releases.

Without a release: copy the three files into
`<vault>/.obsidian/plugins/obsidian-git/` with a file manager that shows hidden
folders.

If your vault syncs `.obsidian/plugins` through Git, do not also commit these
files from several devices with different builds.

## Release

Enable Actions on the fork once, then push a tag matching the version in
`manifest.json`:

```sh
git tag 2.99.0 && git push origin ui-conflict-merge 2.99.0
```

## Update from upstream

```sh
git fetch upstream && git merge upstream/master
pnpm run all && pnpm run build
```

Raise the version in `manifest.json`, `package.json` and `versions.json` before
releasing again.
