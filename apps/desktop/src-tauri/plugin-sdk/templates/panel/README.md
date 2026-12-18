# {{NAME}}

A Qubit plugin made from the Panel template.

- `plugin.json` is the manifest: id, name, permissions and commands.
- `index.html` is the panel, shown in Qubit under Plugins.
- `main.js` uses the API in `window.qubit`, loaded by `qubit-sdk.js`.

Panels cannot run inline scripts or reach the network. Put code in .js files.
See the plugin guide on the Qubit website for the full API.
