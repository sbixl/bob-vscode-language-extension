# Bob BuildTool Language Extension

VS Code support for the YAML files of the [Bob BuildTool](https://github.com/BobBuildTool/bob):

- Syntax highlighting for Bash, PowerShell and Python scripts embedded in the YAML files
- Code completion inside these scripts

## Code completion

Completions inside a script come from the extension you have installed for that language. For PowerShell this is the [PowerShell extension](https://marketplace.visualstudio.com/items?itemName=ms-vscode.PowerShell), for Python for example [Pylance](https://marketplace.visualstudio.com/items?itemName=ms-python.vscode-pylance).

### Hiding the PowerShell terminal

The first completion in a PowerShell script starts the PowerShell extension, which opens its "PowerShell Extension" terminal. The extension needs this terminal to provide completions, but it can run hidden. To do so, add this to your `settings.json`:

```json
"powershell.integratedConsole.startInBackground": true
```

The setting also applies when you work with regular `.ps1` files. To show the hidden terminal, run the command **PowerShell: Show Extension Terminal**. It cannot be hidden again once it has been shown.

To keep the terminal in the terminal list and only prevent the panel from opening on startup, use this setting instead:

```json
"powershell.integratedConsole.showOnStartup": false
```
