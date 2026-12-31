# Bob BuildTool Language Extension

[![Build](https://github.com/sbixl/bob-vscode-language-extension/actions/workflows/build.yml/badge.svg?branch=main)](https://github.com/sbixl/bob-vscode-language-extension/actions/workflows/build.yml?query=branch%3Amain)
[![Test](https://github.com/sbixl/bob-vscode-language-extension/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/sbixl/bob-vscode-language-extension/actions/workflows/test.yml?query=branch%3Amain)

Edit the scripts in your [Bob BuildTool](https://github.com/BobBuildTool/bob) recipes as comfortably as standalone script files, with syntax highlighting and code completion for Bash, PowerShell and Python right inside the YAML.

<!-- TODO: Add a GIF or PNG here (no SVG): open a recipe, show the highlighting, trigger a completion.
![Highlighting and code completion in a Bob recipe](images/demo.gif)
-->

## Features

- **Syntax highlighting** for the scripts embedded in recipes and classes.
- **Code completion** inside these scripts, provided by the language extensions you already use.
- **Automatic language detection** that follows Bob's own rules, including inheritance, layers and `multiPackage`.
- **Go to definition** for the recipes in `depends`, the classes in `inherit` and the tools in `buildTools` and similar sections.

If a recipe provides its scripts in several languages, each one is highlighted and completed in its own language:

```yaml
buildScriptBash: |
    make -j "$(nproc)"

buildScriptPwsh: |
    Get-ChildItem -Path $PWD -Filter *.sln
```

## Getting started

1. Install the extension.
2. For code completion, install the extension for your script language (see below).
3. Open a recipe of your Bob project. There is nothing to configure.

A folder is recognized as a Bob project if it contains a `recipes` directory and at least one of `config.yaml`, `default.yaml` or `classes`. Other YAML files are left alone.

## How the script language is determined

The language of scripts with a suffix, such as `buildScriptBash`, `buildScriptPwsh` or `buildScriptPython`, is given by the suffix. For scripts without a suffix, such as `buildScript`, the first of these settings that is present applies, just like in Bob:

1. `scriptLanguage` in the [recipe](https://bob-build-tool.readthedocs.io/en/latest/manual/configuration.html#configuration-recipes-scriptlanguage)
2. `scriptLanguage` in the classes that the recipe inherits
3. `scriptLanguage` in [`config.yaml`](https://bob-build-tool.readthedocs.io/en/latest/manual/configuration.html#configuration-config-scriptlanguage). Recipes in a layer use the `config.yaml` of that layer.
4. Bash, which is Bob's default

## Go to definition

Ctrl+click (macOS: Cmd+click) a name, or press F12 on it, to open the file that defines it: the recipe for a package in `depends`, the class for an entry of `inherit`, or the `provideTools` entry for a tool in `checkoutTools`, `buildTools` or `packageTools` (also with the suffix `Weak`). This works in recipes and classes and across layers.

For packages of a `multiPackage` recipe, the cursor is placed on the entry of the package. For names from the `aliases` directory, the alias file is opened.

Several recipes can provide a tool with the same name. Which one Bob uses depends on the dependency tree, so VS Code lets you choose between all of them.

## Code completion

Highlighting works out of the box. Completions come from the extension that is installed for the respective language:

| Script language | Extension |
| --- | --- |
| Bash | [Bash IDE](https://marketplace.visualstudio.com/items?itemName=mads-hartmann.bash-ide-vscode) |
| PowerShell | [PowerShell](https://marketplace.visualstudio.com/items?itemName=ms-vscode.PowerShell) |
| Python | [Pylance](https://marketplace.visualstudio.com/items?itemName=ms-python.vscode-pylance) |

## Known limitations

- Scripts must be written as YAML block scalars (`|` or `>`).
- If the packages of a `multiPackage` recipe use different languages, all scripts without a suffix in that file are treated as the language that applies to the top level of the recipe.
- A class file does not reveal which recipes inherit the class. Its scripts without a suffix use the `scriptLanguage` of the class or its parent classes, or else the one in `config.yaml`, even if an inheriting recipe sets a different language.
- Dependencies whose name contains a variable or function call, such as `toolchain-${ARCH}`, cannot be followed.

## Troubleshooting

### A PowerShell terminal opens

The PowerShell extension needs its own terminal to provide completions. To run it hidden, add this to your `settings.json`:

```json
"powershell.integratedConsole.startInBackground": true
```

This also applies to regular `.ps1` files. The command **PowerShell: Show Extension Terminal** brings the terminal back, after which it cannot be hidden again.

## Feedback

Found a bug or missing a feature? Please [open an issue](https://github.com/sbixl/bob-vscode-language-extension/issues).
