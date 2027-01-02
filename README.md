# Board2PGN

**Film a real chessboard and get a live digital board and a PGN file.**

![Four moves on a filmed board appear on the digital board and in the list of moves](docs/images/game.gif)

*A synthetic video, analyzed at 2× speed.* [Watch the full demo](docs/demo.mp4) or [read the manual](docs/manual.md).

**[Try it online](https://board2pgn.glzalomateo.dev)**, with nothing to install.

## What it does

- Follows the game through a fixed camera, or from a video file.
- Shows the moves live on a digital board.
- Analyzes a video at 0.1× to 8×.
- Corrects an earlier move by itself when what comes later shows that it was another one.
- Accepts only legal moves when you correct the game by hand.
- Lets you change any move: right-click it and press **Change**. A video goes on from there.
- Lets you rotate the digital board, and change its size and that of the video.
- Saves the game as PGN, which any chess program can open, and keeps your earlier games in the browser.
- Shares a game: a QR code or a link with all its moves inside.
- Shows several boards together, live: each phone scans the code of a room to watch, or to add its own board.

The video never leaves your device: the model runs in the browser. When you share a game live, only its moves, the names, the date and the result are sent.

## Quick start

You need [Docker](https://docs.docker.com/get-docker/).

```sh
git clone https://github.com/MateoGlzAlon/board2pgn.git
cd board2pgn
make provision     # build and start the app
```

Open `http://localhost:8080`. To stop the app, run `make deprovision`. It also makes the app delete the games saved in the browser the next time you open it, so export them first if you want to keep them.

**On a phone:** connect it to the same Wi-Fi and open the `https://…:8443` address that `make provision` prints. The browser warns you about the certificate because it is self-signed: choose to continue.

**On Windows, without `make`:** run `docker compose up -d --build --wait` to start it and `docker compose down` to stop it.

**Port taken?** Run `make provision HTTP_PORT=8081 HTTPS_PORT=8444`.

**Without Docker:** with Node.js 22 or newer, run `npm install` and `npm run dev`, then open `http://localhost:5173`.

## How to use it

1. Set up the pieces in the initial position and fix the camera so that it sees all 64 squares. From above is best.
2. Choose **Use the camera** or **Open a video**.
3. The app looks for the board by itself. If it does not find it, tap its four corners. Press **Start**.
4. Play. Look at the list of moves from time to time, above all at the ones with an amber dot, which the app is not sure about. To correct one, right-click it, press **Change** and drag the right piece on the digital board.
5. Press **Save PGN**.

![The grid fitted to the board](docs/images/corners.jpg)

## Several boards at once

1. Press **Open a room** on a computer or a TV that everybody sees.
2. Keep that page open: the room works only while it is.
3. Each phone scans the code, to watch or to add its own board. With the app already open, press **Join a room as a viewer** or **Join a room as a camera** and write the code.

![A room with two games and the code to join](docs/images/room.jpg)

The [manual](docs/manual.md#watch-several-boards-together) explains it step by step.

## How it works

1. The app finds the board in the picture, or you mark its four corners. They tell it where each square is.
2. The app looks at up to 8 frames per second. In each one, a small neural network says which squares are empty, white, black or covered by a hand. If the board slides on the table, the grid follows it.
3. The app keeps the 60 legal games that best explain all the frames so far and shows the best one, so it can correct an earlier move by itself.
4. If the board does not match that game for 10 seconds, it warns you.

The network runs in the browser, with [ONNX Runtime Web](https://onnxruntime.ai). It was trained only on synthetic pictures, and [src/model/](src/model/README.md) has everything to train it again. The rules come from [chess.js](https://github.com/jhlywa/chess.js).

The live rooms have no server of their own: the browser that opens a room passes the moves on to the others, which connect directly to it with WebRTC. Only to find each other they use the free public service of [PeerJS](https://peerjs.com), which does not see the moves, and a server of Google that tells each device its internet address. Some networks, like those of many phones, do not let two devices connect directly: for them the site can have a relay, which passes the moves on without being able to read them.

To have the relay on Vercel, where it is free up to 1,000 GB a month:

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), open **Realtime > TURN Server** and create a key.
2. In the Vercel project, add its ID as `TURN_KEY_ID` and its secret as `TURN_KEY_TOKEN`, under **Settings > Environment Variables**.
3. Deploy again.

Without them the rooms still work where a direct connection is possible.

## Accuracy

A move is made by one player. Nothing was corrected by hand.

| Videos | Moves found | Extra moves | Exact games |
| --- | --- | --- | --- |
| 11 real games | 595 of 627 (95 %) | 40 | 3 of 11 |
| 11 synthetic games | 296 of 307 (96 %) | 3 | 8 of 11 |

The real games also helped to choose the settings, so expect somewhat worse results with a new one. These videos were read at fixed moments. In the browser the moments vary, so the same video can give slightly different moves each time: one of the exact games got two of its last moves wrong in most tries at 8×. [Results of each test video](docs/results.md).

## Limits

- It can miss a move or record a wrong one. Check the list before you save the game.
- It has not been tested on a real phone, with a physical camera, or in Safari with the current model.
- The network sees colours, not kinds of pieces. It works out the piece from the legal moves, so one wrong move can bring others.
- The game must start from the initial position, and the camera must not move. The board may slide a little.

## Development

```sh
npm install
npm run dev     # the app, with live reload
npm test        # the tests
```

| Folder | What is in it |
| --- | --- |
| `src/` | The app, with a folder for each part: `home`, `corners`, `video`, `model`, `game`, `share`, `live` and `ui` |
| `test/` | The tests, and in `test/app` a walk through the whole app |
| `tools/` | Measures the detector, makes the synthetic videos and the pictures of these pages |
| `docs/` | The manual, the results and the demo |

[CONTRIBUTING.md](CONTRIBUTING.md) explains the commands and how to propose a change.

## License

[MIT](LICENSE) © 2026 Mateo González.

The chess pieces are the "Cburnett" set by Colin M.L. Burnett, under a BSD license. The font is [Prompt](https://github.com/cadsondemak/prompt), by Cadson Demak, under the SIL Open Font License. The app also includes chess.js (BSD), React (MIT) and ONNX Runtime Web (MIT). Their licenses are in [NOTICE.txt](public/NOTICE.txt).
