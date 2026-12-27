# Example App

This folder contains a React Native example app that demonstrates the markdown chat flow for this repo:

- message list rendered with `Markdown`
- composer fixed to the bottom
- markdown input using `MarkdownEditor`, with a plain/rich toggle and a switch for table grids
- send button that appends the drafted markdown to the chat

## Run It

Install the library's packages in the repository root first, then the app's here:

```sh
(cd .. && npm install)
npm install
npm start
```

In another terminal:

```sh
npm run android
```

Or on iOS:

```sh
bundle install
cd ios
bundle exec pod install
cd ..
npm run ios
```

## Local Package Resolution

The example imports the local source from `../src`, and [metro.config.js](metro.config.js) watches the repo root so changes to the library are reflected in the app during development.
