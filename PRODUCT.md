# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The author and other developers. Board2PGN is a personal, open source project, and it has no other confirmed audience yet.

Their main situation: at a computer, with a video of a real chess game already recorded. They want the game as a PGN file without writing the moves down.

Undecided: whether it will be aimed at a wider public, such as club players or people who record games.

## Product Purpose

Board2PGN turns a video of a real chessboard into a digital game. It shows the moves on a digital board and saves them as PGN.

It succeeds when a person opens a video, corrects the few wrong moves and leaves with the right PGN.

## Positioning

A small neural network reads the board inside the browser, and the rules of chess work out the moves. It needs a normal chess set and one fixed camera: no electronic board and no server.

## Operating Context

1. Open a video, or use the camera.
2. The app finds the board by itself. If it does not, mark its four corners.
3. The app analyzes the video, at 0.1× to 8×, and lists the moves.
4. Go back in the video and correct wrong moves on the digital board.
5. Save the PGN.

**Opening a video on a computer is the workflow that must never get worse.** The live camera and phones are supported, but come second.

It runs from Docker (`make provision`) or with Node (`npm run dev`).

## Capabilities and Constraints

- The model sees only the real board, in the video. It never looks at the digital one, but corrections made there change how the analysis goes on.
- It tells empty, white and black squares, and hands. It does not know the kinds of pieces: it works them out from the legal moves.
- It can miss moves or record wrong ones, sometimes without a warning. Correcting must stay easy, and the app must not claim certainty.
- The same video can give slightly different moves each time.
- The game must start from the initial position. The camera must not move; the board may slide a little.
- Games are saved only in the browser. `make deprovision` makes the app forget them.
- A game can be shared as a link with its moves inside, or live in a room with several boards. The browser that opens a room is its server, and the others connect directly to it. PeerJS, a free public service, helps them to find each other. When their networks do not allow it, a relay of Cloudflare can pass the moves on.
- Not tested: rooms with real phones, real phones as cameras, physical cameras, and Safari with the current model.

## Brand Commitments

- The name is written `Board2PGN`, and `board2pgn` in addresses, files and commands.
- The interface is only in English.
- Free and open source under the MIT license: no accounts and no payments.
- The video never leaves the device. Sharing is always a choice, and sends only the moves, the names, the date and the result.

## Evidence on Hand

- Accuracy: 595 of 627 moves found in 11 real games, 40 extra moves, 3 exact games. Those games also helped to choose the settings, so it is not a clean test. Measured before the last reorganization of the code. See `README.md`.
- Results of each test video: `docs/results.md`.
- Demo and pictures, from synthetic videos: `docs/demo.mp4`, `docs/images/`.
- The real test videos have no license to be shared: never use them in public material.
- There are no testimonials, users to quote, or press. Do not invent them.

## Product Principles

1. The video workflow on a computer comes first. Improve the rest without making it worse.
2. Privacy by design: no feature may send the picture of the board anywhere.
3. Be honest about mistakes: show what was found and make it quick to correct.
4. Keep it simple to run and to contribute to: no accounts, few dependencies, and no server of our own.
