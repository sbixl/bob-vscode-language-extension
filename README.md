# Bob BuildTool Language Extension

Edit the scripts in your [Bob BuildTool](https://github.com/BobBuildTool/bob) recipes as comfortably as standalone script files, with syntax highlighting and code completion for Bash, PowerShell and Python right inside the YAML.

<!-- TODO: Add a GIF or PNG here (no SVG): open a recipe, show the highlighting, trigger a completion.
![Highlighting and code completion in a Bob recipe](images/demo.gif)
-->

## Features

- **Syntax highlighting** for the scripts embedded in recipes and classes.
- **Code completion** inside these scripts, provided by the language extensions you already use.
- **Automatic language detection.** The extension determines the language of your scripts by Bob's own rules. It takes `scriptLanguage` in recipes, classes and `config.yaml` into account, including inheritance, layers and `multiPackage`.

A recipe can also mix languages. Each script is highlighted and completed in its own language:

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

## Code completion

Highlighting works out of the box. Completions come from the extension that is installed for the respective language:

| Script language | Extension |
| --- | --- |
| Bash | [Bash IDE](https://marketplace.visualstudio.com/items?itemName=mads-hartmann.bash-ide-vscode) |
| PowerShell | [PowerShell](https://marketplace.visualstudio.com/items?itemName=ms-vscode.PowerShell) |
| Python | [Pylance](https://marketplace.visualstudio.com/items?itemName=ms-python.vscode-pylance) |

## Known limitations

- Scripts must be written as YAML block scalars (`|` or `>`).
- Scripts without a language suffix, such as `buildScript`, all use the same language within a file. This matters only if the packages of a `multiPackage` recipe use different languages.
- The language of a class can depend on the recipe that inherits it. In class files, the extension uses the language set by the class or its parent classes, and otherwise the project default.

## Troubleshooting

### A PowerShell terminal opens

The PowerShell extension needs its own terminal to provide completions. To run it hidden, add this to your `settings.json`:

```json
"powershell.integratedConsole.startInBackground": true
```

This also applies to regular `.ps1` files. The command **PowerShell: Show Extension Terminal** brings the terminal back, after which it cannot be hidden again.

## Feedback

Found a bug or missing a feature? Please [open an issue](https://github.com/sbixl/bob.buildtool.vscode.plugin/issues).
