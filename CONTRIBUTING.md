# Contributing

## Set up

You need Node.js 22 or newer. The tools and the walk through the app also need [ffmpeg](https://ffmpeg.org) and a browser:

```sh
npm install
npx playwright install chromium
```

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the app at `http://localhost:5173` |
| `npm run dev:fake` | Runs the app with a fake detector that follows a script |
| `npm run phone` | Serves the app over HTTPS on port 4173, for a phone on the same Wi-Fi |
| `npm test` | Runs the Node tests |
| `npm run test:app [folder]` | Walks through the app in Chromium and saves screenshots |
| `npm run test:live [folder]` | Films two boards in Chromium and follows them from other pages |
| `node tools/measure/evaluate.js --help` | Measures the detector on the test videos |
| `node tools/measure/find.js` | Measures how often the board is found by itself, on the labelled pictures of [src/model](src/model/README.md). `node src/model/training/stills.js start 400` makes some of them |
| `node tools/measure/corners.js` | Measures how well the grid fits itself to the board |
| `make help` | Lists the Docker and setup commands |

Add `?corners=x,y,x,y,x,y,x,y` to the address to skip marking the corners. The order is a8, h8, h1, a1, in video px.

The part after the `#` chooses the page: `#room=ABC234` shows a room, `#join=ABC234` adds this board to it and `#game=…` shows a shared game.

## Where things are

`src/App.jsx` joins the screens. Each part has its folder:

| Folder | What it does |
| --- | --- |
| `src/home` | The first screen |
| `src/corners` | Finds the board, marks the corners and fits the grid |
| `src/video` | The camera, the video files, the speed and the analysis loop (`capture.js`) |
| `src/model` | The AI model: turns pictures into moves, in a worker. Its [README](src/model/README.md) explains each file and how to train it |
| `src/game` | The digital board, the list of moves, the saved games, the PGN and the names of the openings |
| `src/share` | The Share window, the links with a game inside and the QR codes |
| `src/live` | The rooms: `table.js` keeps the boards in the browser that opened the room, `peer.js` connects the browsers, and `live.js` sends this board and follows those of the others |
| `api` | The only code that runs outside the browser: a Vercel function that gives the rooms a pass for the relay |
| `src/ui` | Dialogs, icons, settings, sounds, keyboard focus and the bars that change sizes |

Outside the app:

- `test/fixtures`: the correct moves and corners of each test video.
- `test/app`: the walk through the app and its fake detector.
- `tools/measure`: measures the detector and the corner fitting.
- `tools/synth`: makes the synthetic videos.
- `tools/docs`: makes the demo and the README pictures.

## Before you send a change

Only the owner can change `main`, so fork the repository and open a pull request.

1. Run `npm test`, `npm run test:app` and `npm run test:live`.
2. If you change the detector or the corner fitting, measure it too: `node tools/measure/evaluate.js --games synth_diag1,synth_vert1`.
3. If you change what people see, update `docs/manual.md`. `node tools/docs/screenshots.js` and `node tools/docs/record-demo.js` make the pictures and the demo again.
4. Do not add videos that you have no permission to share.

The test videos are not in the repository, and the real ones cannot be shared. You can make the synthetic ones on a Mac, for example with `node tools/synth/render.js synth_diag1`.
