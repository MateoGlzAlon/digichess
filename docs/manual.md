# Board2PGN manual

Board2PGN watches a real chessboard through a fixed camera and records the game on a digital board and in a PGN file.

## Quick start

Open [board2pgn.glzalomateo.dev](https://board2pgn.glzalomateo.dev) and go to step 2, or run the app on your computer:

1. Open [Docker](https://docs.docker.com/get-docker/) and run `make provision` in the project folder.
2. Open `http://localhost:8080`, or that address, and choose **Use the camera** or **Open a video**.
3. The app looks for the board by itself. When the grid is on it, press **Start**. If it is not found, tap its four corners.
4. Play. The moves are recorded on their own.
5. Press **Save PGN**, then **Download PGN**.

No board at hand? Press **Try an example** to see it work with a short video. That game is not saved.

To stop the app, run `docker compose stop`. `make deprovision` also removes it, and the next time you open the app it deletes your saved games: export them first.

On Windows, without `make`, use `docker compose up -d --build --wait` and `docker compose stop`.

> **Not tested yet:** phones and physical cameras. Video files work in Chromium on a Mac. **Use the camera** works in Chromium with a simulated camera.

## Place the phone

1. Set up the pieces in the initial position.
2. Fix the phone on a stand or a shelf so that it cannot move. Do not hold it.
3. Make sure all 64 squares are in the picture. Directly above the board is best. An angle also works if the pieces do not hide each other much.
4. Avoid strong shadows and reflections on the board.
5. Do not move the phone until the game ends. If the board slides a little, the grid follows it.

## Open the app on a phone (not tested yet)

1. Connect the phone and the computer to the same Wi-Fi.
2. Run `make provision`. It prints an address like `https://192.168.1.20:8443`.
3. Open that address on the phone and accept the certificate warning.
4. Press **Use the camera** and allow access.

## Mark the corners

1. The app looks for the board and puts the grid on it. With the camera, the grid follows the board until you press **Start** or move a corner. Check that it lines up with the 64 squares.
2. If it finds nothing or something else, press **Clear** and tap the four corners of the 64 squares, in any order. The wooden edge does not count. Close is enough, because the grid fits itself. You can tap them while it is still looking.
3. White must be on ranks 1 and 2. If it is not, press **Rotate** until it is.
4. If the grid is off, drag a ring to move that corner.
5. Press **Start**.

**Find board** looks for it once more. If it is not sure, it puts the rings where the board seems to be: drag each one to a corner and press **Fit the grid**.

To go on with a game, set up the pieces as the game left them first: that is how the app recognizes the board. If you tap the corners in such a game, the grid does not fit itself, so check it with extra care.

## Play

1. Make your move and take your hand away.
2. The move appears on the digital board and in the list. The status changes to the next player, such as "Black to move".
3. Check the list from time to time. It can be wrong. Sometimes it changes an earlier move by itself, when what comes later shows that it was another one.

A video must start from the initial position. It is analyzed on your device and is never uploaded. Keep the tab visible: hiding it pauses the analysis.

To analyze a video sooner, set a speed of up to 8× next to **Pause**: press − and + or type it. **Fastest** (two arrows on narrow screens) goes straight to 8×. If your device cannot keep up, it goes as fast as it can. Safari cannot go above 2×; for more, use Chrome. The speed goes down to 0.1×. If moves are missing at high speed, change to 1×, go back to the last right move and press **Go on**.

To make the video or the digital board bigger or smaller, drag the bar under it. If there is no room for both, the other one shrinks. Double-click a bar to go back to the usual sizes. A phone lying on its side has no bars.

To see the digital board from the other side, press the round arrow under it. Press it again to turn it back.

If the real board does not match the digital one for 10 seconds, the app tells you.

With the sound on, two notes tell you that a video has finished or that the board does not match.

## Check the doubtful moves

The app reads the game in two ways. Where they do not agree, the move gets an amber dot.

1. When the video or the game ends, press **Check 1 doubtful move**, or the number there is.
2. In a video, that moment plays again. To repeat it, press **See again** or the space bar.
3. Press **It is right** or **Change it**. **Later** leaves the rest for another time.

A mark is not always a mistake, and not every mistake has a mark. Look at the other moves too.

## Change a move

1. Right-click the move in the list and press **Change**. On a phone, press the move and then the **Change** button below the list.
2. The digital board goes back to just before that move. Drag the right piece, or press it and then its square. **Cancel** leaves the move as it was.

What happens to the later moves:

- **In a video:** they are deleted and looked for again from there.
- **With the camera or in a saved game:** they stay. If some are no longer possible, the app asks you before it deletes them.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| "The real board does not match…" | Put the pieces back as they should be, or use **Add move**. **Ignore** hides the warning. A video does not wait. |
| A wrong move | [Change it](#change-a-move). |
| A missing move | Go to the moment after it, press **Add move** and make it on the digital board. With the camera, moves can only be added at the end. |
| "…it is not a legal move" | That piece cannot go there, so nothing changes. Try again or press **Cancel**. |
| A promotion to a rook, bishop or knight | The app assumes a queen. Correct it like any other wrong move: when you move the pawn, the app asks for the piece. |
| The grid no longer lines up | Press **Recalibrate** (with videos and on narrow screens, only an icon with four corners), adjust the corners and press **Start**. With a video, the analysis starts over and the moves are deleted. |
| **Undo** is missing | You are looking at one of the moves. Press the last arrow button under the board. |
| The camera or the video does not open | Press **Cancel** and try again. |
| "This room is not open now" | Open the page that has the room again and keep it open. |
| "This network blocks the connection" | Some networks, above all mobile data and guest Wi-Fi, do not let two devices connect directly. Put both on the same Wi-Fi, or try another network. |
| `make provision` says a port is taken | Run `make provision HTTP_PORT=8081 HTTPS_PORT=8444` and open that port. |

To see an earlier moment of a video without changing anything, press a move or drag the line under the video. **See again** plays that move once more; the last arrow button goes back to where the analysis was.

## Replay and save

1. Use the left and right arrow keys or the arrow buttons under the board, or press a move in the list.
2. In a saved game, press **Play the game** (the triangle under the board) to watch it move by move.
3. To write a note about a move, go to it and use the box under the list. Moves with a note have a dotted line. If you change an earlier move of a video, a note comes back only when its move is found again. The notes go into the PGN file, but not into links, rooms or Chess.com.
4. Press **Save PGN** and add the names, the Elo and the result if you want.
5. Press **Download PGN**, or **Copy** to paste it somewhere else. Any chess program can open it. **Chess.com** analyzes it there: it opens chess.com with the moves, the names, the Elo, the date and the result, to see the mistakes with an engine. If chess.com does not show the names, press the button again.
6. **Print** makes a score sheet with the moves, the notes and the last position, on paper or as a PDF.

The pieces that each side has taken are above the list.

The browser keeps your games, until you run `make deprovision`: the app then deletes them the next time you open it. On the Home screen, the last game has three buttons:

- **View game** opens it.
- **Continue** goes on with the camera from the last position. When you press **Start**, the app shows that position. Set up the real pieces like that and press **Yes, continue**.
- The bin deletes it.

**Use the camera** and **Open a video** start a new game. With its first move, the one before goes to **Your games**, further down. There you can:

- Open or delete each game, and search when there are more than six. With the name of a player, you also see how many games that player won, drew and lost.
- Change the names, the Elo and the result with the pencil.
- **Import** a PGN file, also by dropping the file on the page, or **Paste** its text. A game that is already there is not added again.
- **Export** all of them in one PGN file. Do it before you clear the data of the browser, which also deletes the games.

## Share a game

Press **Share** at the top of the game. **A copy** gives a link, or a QR code, with all the moves inside. Whoever opens it can go through the game and save it. The link does not change when the game goes on.

The link opens the public page, [board2pgn.glzalomateo.dev](https://board2pgn.glzalomateo.dev). The moves, the names, the date and the result travel inside the link, after the `#`, which browsers do not send to the server.

**The position** gives the board of the move you are looking at: **Picture** saves it as an image, and **Copy FEN** copies it as text for other chess programs.

## Watch several boards together

A room shows the boards of several phones at once, live. It works on the public page too. The devices need internet to join, and it is best to have them all on the same Wi-Fi: with mobile data the connection is often blocked, and the phone says so.

The browser that opens the room passes the moves on to the others. **Keep that page open and visible:** when it is closed, the room stops. Open it on a computer if you can, because a phone stops the page when it is locked or shows another app.

**To show the games on a big screen:**

1. On the Home screen of that computer, press **Open a room**.
2. Each player scans the QR code with the phone, writes the names if they want, puts the phone on its stand and presses **Film my board**. Then the game starts as usual.
3. All the boards are seen at once on a computer, also in a simultaneous exhibition with 12 players. The button with four corners fills the screen. The code stays in sight, so more people can join.
4. The dot of each board is green while its game goes on, amber when it is paused and grey when it is finished or not connected.
5. Whoever only wants to watch presses **Only watch** after scanning the code, or **Join a room as a viewer** on the Home screen. Press a board to see it big, or **Choose boards** to see only some of them. The choice is only for your screen.

**What only the person who opened the room can do**, on the page where it was opened:

- **New boards:** turn this switch off when everybody is in. The room then takes no more boards, and a phone that scans the code is told so. The ones that are already in go on.
- **Finish:** press it on a board and say who won, or that it was a draw. The board becomes small for everybody, under **Finished**, and keeps that result even if its phone goes on filming. Press it there, and then **Bring back**, if it was a mistake.

With the app already open, there is no need to scan: on the Home screen, press **Join a room as a viewer** or **Join a room as a camera** and write the six letters and numbers of the room.

**To share a game that has already started:** press **Share**, then **Share live**, and let the others scan the code.

- Only the moves, the names, the date and the result are sent, never the video. Whoever has the code can watch and add boards, but nobody can change the board of another person.
- A phone that films has to keep the page open and visible. If it stops, its board says "Not connected" and comes back by itself.
- Back on the Home screen, your board stays in the room as "Paused". To show a saved game there, open it and press **Share**, then **Show it in the room**.
- **Stop sharing** takes your board out of the room. If you opened the room with **Share live** and nobody else has a board in it, the room ends.
- If the page that has the room is loaded again, the room comes back with the same code and the others connect again by themselves. In the same browser, the address of the room opens it again too.
- Only the browser that opened the room keeps its finished games, until it opens another room. Any other board that is not connected disappears after two hours.
- The devices connect directly to the one that has the room, so they can know each other's internet address (IP). The service of [PeerJS](https://peerjs.com) helps them to find each other. It sees those addresses and the code of the room, but not the moves. A server of Google (`stun.l.google.com`) tells each device its own address, so it sees it too. **Save in my games** keeps a copy of a game you are watching.

## Settings and keyboard

The button with two sliders at the top opens the settings: light or dark, and a click or a voice for the moves and the warnings.

| Key | What it does |
| --- | --- |
| Left and right arrows | Move by move |
| Home and End | First and last move |
| Space | Pause, play a saved game, or see a move of the video again |
| F | Rotate the digital board |
| A | Add a move |
| S | Save the PGN |
| Esc | Cancel |

## Without Docker

1. Install [Node.js](https://nodejs.org) 22 or newer.
2. Run `npm install`, then `npm run dev`.
3. Open `http://localhost:5173`.

## Limits

- The game must start from the initial position.
- It has not been tested on a real phone, with a physical camera, or in Safari with the current model.
- If a video is damaged in its last 4 seconds, Safari may finish without a warning. Check the last moves.
- In difficult videos the app can miss moves or record a wrong one. Check the list and fix it as shown in "If something goes wrong".
- Rooms have been tested with several browsers on one computer, not with real phones or between two networks. On some networks they cannot connect.

## Accuracy

In 11 real games, the app found 595 of 627 moves and added 40 wrong ones. Three games were exact. The [results](results.md) show each test video.
