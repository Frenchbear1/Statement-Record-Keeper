# Punch In

The phone app staff use to clock in and out, and the small mailbox that carries their hours to Backbone on the office computer.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Frenchbear1/Statement-Record-Keeper/tree/main/clock)

## Put it online, once

Backbone walks through this on its **Time clock** page. Every office has its own Punch In, in its own Cloudflare account.

1. Make a free Cloudflare account that belongs to the office. Use an office email address and turn on two-factor sign-in.
2. In Backbone, open **Time clock** and copy the setup code.
3. Use the button above. Cloudflare makes a copy in your own GitHub account and asks for `SETUP_CODE`: paste the code there.
4. Copy the address it gives you, like `punch-in.youroffice.workers.dev`, paste it into Backbone and choose **Connect**.

If Punch In is already online without a code, add one in Cloudflare: **Workers & Pages**, **punch-in**, **Settings**, **Variables and Secrets** near the top, **Add**, type **Secret**, name `SETUP_CODE`, then **Deploy**. Don't use the similar section under **Build**: those values never reach the running app.

Until it has a setup code, Punch In lets nobody connect. After that it takes the code to connect, so knowing the address is not enough. Whoever holds the code can also take the clock back from another copy of Backbone, which signs out every phone and starts it empty.

Then, under **Staff phones**, choose **Set up phone** next to a name. They scan the picture, pick a username and password, and they're in.

## What is stored where

| Place | What it holds |
| --- | --- |
| The phone | That person's own hours and what the office shares with them |
| Cloudflare | Sealed boxes, when each one arrived, and fingerprints used to check sign-ins |
| The office computer | The full record, in Backbone's encrypted books |

- Everything is encrypted on the device with a key that belongs to one person and is known only to their phone and the office. Names, times, pay and notes can't be read at Cloudflare.
- Passwords never leave the phone. The mailbox gets a value made from the password through 600,000 rounds of PBKDF2, and keeps only a fingerprint of that.
- One-time codes work once, for 7 days. Wrong guesses make the next try wait longer, up to an hour.
- The record is only ever added to. Changing a time adds a line that says who changed it, when, and from what, so the original stays visible to the office.
- A clock-in with no signal is kept on the phone and sent later. The office sees that it arrived late.
- Boxes the office has already collected are removed from Cloudflare after 400 days. Backbone keeps its own copy.

## Working on it

```
npm install
npm run dev     # the app and mailbox on this computer
npm test        # hours, encryption, and the mailbox on Cloudflare's own runtime
```
