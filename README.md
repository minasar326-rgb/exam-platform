# منصة الامتحانات — Online Exam Platform

Arabic (RTL) exam platform for a tutor and his students.

- **Frontend:** static site (HTML/CSS/JS, Firebase JS SDK from CDN) hosted on GitHub Pages.
- **Backend:** Firebase (Firestore database + Firebase Auth). No server to run, free Spark plan.
- **Student page:** `exam.html?e=<examId>` — the link the teacher sends. It only opens the exam.
- **Teacher page:** `admin.html` — sign in with the teacher's Google account.

## How the rules keep it honest
`firestore.rules` is the backend. It enforces:
- Students can read an exam and its questions only if they have its ID (unguessable, random).
- Answer keys live in `keys/{examId}`, readable only by the teacher account.
- One attempt per device: the attempt document ID is the device fingerprint hash, so a second
  `create` fails. Changing the name does not help.
- After the exam is submitted or locked, no more writes are possible.
- A hard time limit: rules compare `request.time` with `startedAt + duration` from the exam doc,
  so a doctored clock or a paused tab cannot buy extra time.

## Setup notes
1. `site/config.js` holds the public Firebase web config.
2. Paste `firestore.rules` into Firebase Console → Firestore → Rules → Publish.
3. Enable Google sign-in (and Email/Password) in Firebase Auth, and add the GitHub Pages domain
   to Auth → Settings → Authorized domains.
4. Deploy the `site/` folder to GitHub Pages.

## Known limits (Spark plan)
- Images are stored compressed inside the question document (max ~900 KB base64); PDFs are
  capped at ~700 KB. Firebase Storage on a new project needs the paid Blaze plan, so files are
  kept in Firestore to stay free.
- Scoring runs in the teacher's admin page ("تصحيح تلقائي للكل") because Cloud Functions also
  need Blaze. Students see their score after the teacher grades.
