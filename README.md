# PDF Homework

Turns a worksheet PDF into an online fill-in-the-blanks homework task. Answers are marked automatically and saved to a Google Sheet that you own. A results page analyses the class's answers.

**Student names are never sent online.** Each student signs in with a random code, like `K7QF-2M8`. The list matching codes to names stays on your own computer and in a class list file you keep.

| Page | Who uses it | What it does |
|---|---|---|
| `index.html` | everyone | Home page |
| `builder.html` | teacher | Upload a PDF, click to place answer boxes, enter the answer key and skill tags, publish |
| `students.html` | teacher | Paste a class list, create a random code for each student, print code slips, download the class list file |
| `do.html?t=TASK` | students | Enter their code, fill in the boxes on the worksheet and submit. Shows the score straight away if you turn that on |
| `results.html` | teacher | Class average, % correct per question, common wrong answers, students × questions grid, students × skills grid, CSV download |
| `apps-script/Code.gs` | — | The back end, which runs in your Google account |

Setup takes about 15 minutes and is only done once.

---

## Step 1: Create the Google Sheet and back end

1. Go to <https://sheets.new> to create a blank Google Sheet. Name it something like **PDF Homework – data**.
2. In the Sheet, open **Extensions → Apps Script**.
3. Delete the sample code, then paste in **everything** from `apps-script/Code.gs`.
4. Near the top, change
   ```js
   const TEACHER_KEY = 'change-me';
   ```
   to a password of your own, e.g. `'Pythag-2027!'`. **Don't** give this key to students. You'll type it on the builder and results pages.
5. Click **Save** (the disk icon).
6. Click **Deploy → New deployment**. Click the gear next to *Select type* and choose **Web app**.
   - Description: `v1`
   - Execute as: **Me**
   - Who has access: **Anyone**
7. Click **Deploy**. Google asks you to authorise access. Choose your account. If you see "Google hasn't verified this app", click **Advanced → Go to (project name)**. Then click **Allow**. The script only uses this Sheet and one Drive folder it creates, called *PDF Homework files*.
8. Copy the **Web app URL**. It ends in `/exec`.

> **School Google accounts:** Some school Google Workspace accounts don't allow "Who has access: **Anyone**". If that option is missing, either ask IT to allow it, or set this up with a separate Google account for teaching. "Anyone within your school" won't work here, because students open the homework from a different website.

## Step 2: Connect the website

Open `js/config.js` and paste the URL between the quotes:

```js
export const SCRIPT_URL = 'https://script.google.com/macros/s/AKfy...../exec';
```

## Step 3: Put the website online (GitHub Pages, free)

1. Sign in at <https://github.com> and create a **new repository**, e.g. `homework`. Set it to **Public**.
2. Click **Add file → Upload files** and drag in **all** the files and folders from this package: `index.html`, `students.html`, `builder.html`, `do.html`, `results.html` and the `css`, `js`, `lib` and `apps-script` folders. Then click **Commit changes**.
3. Go to **Settings → Pages**. Under *Branch*, choose `main` and `/ (root)`, then click **Save**.
4. After a minute or two the site is live at `https://YOUR-USERNAME.github.io/homework/`.

(Any static web host works, e.g. Netlify or your school's web server. The pages need to be served from a website. Opening the files directly from your computer won't work.)

---

## Using it

**Set up your classes (once a year)**
1. Open `students.html` (**Class lists**), type your teacher key and click **Connect**.
2. Type a class name, paste the student names (one per line) and click **Create codes**. Only the codes and the class name are sent to your Google Sheet. The names stay in this browser.
3. Click **Download class list file** and keep it somewhere safe, e.g. your school OneDrive. It's the only place names are matched to codes. On another computer, load this file on the Results page to see names there.
4. Click **Print code slips**, cut them up and hand them out. Students type their code each time they open a homework link.
5. If a student loses their code, look it up in the list. If a code has been shared, click **New code**: the old code stops working, and their earlier results stay linked to them.
6. On a shared computer, click **Remove class list from this computer** when you're done.

**Create a task**
1. Open `builder.html`, type your teacher key in the top bar and click **Connect**.
2. Drop a PDF onto the page.
3. **Click** on the worksheet wherever an answer goes to add a box, or **drag** to draw a box of a particular size. New boxes copy the size of the last one you drew. Move a box by dragging it, and resize it with the corner handle.
4. For each box, fill in:
   - **Correct answer.** Put alternatives between `|`, e.g. `12|-12` or `2x+3|3+2x`.
   - **Answer type**
     - *Number*: `0.5`, `1/2`, `1 1/2`, `1,000`, `$12.50`, `x = 3` and `25 cm` are all read as numbers, so `0.5` and `1/2` are both accepted for an answer of 0.5.
     - *Text / expression*: compared ignoring capitals and spaces, so `2X + 3` matches `2x+3`.
   - **Tolerance**, for number answers, e.g. `0.01` for answers to 2 decimal places.
   - **Skill / topic**, e.g. *Pythagoras*. This drives the skills analysis on the results page.
   - Press **Enter** in the answer field to jump to the next box.
5. **Renumber** sorts the boxes into reading order and labels them 1, 2, 3… You can also type your own labels, like `2b`.
6. Choose your settings (whether students see their score, whether they see the correct answers, and whether they can resubmit), then click **Publish**. Copy the student link into Compass, Teams or Google Classroom.

**Publish a worksheet pack (ready-made worksheets).**
1. On the Create task page, click **Choose a worksheet pack…** and pick the `.hwpack` file.
2. Choose a chapter, tick the worksheets you want (or click **Select all shown**), choose the score and resubmit settings, and click **Publish selected**. The answer boxes and answer keys are already set.
3. Click **Download student links (CSV)** to get every link in a spreadsheet, ready to copy into Compass or Teams.
4. **Preview / edit** opens a worksheet in the normal editor, where you can change answers or boxes before publishing it.
5. This browser remembers what you've published. Publishing the same worksheet again updates the existing task instead of making a copy.

**Fix a mistake in the answer key.** Open the task again from the builder, under *Edit an existing task*, change it, and click **Save changes**. The results page re-marks every submission with the updated key.

**Results.** Open `results.html`, choose the task, and filter by class if you need to. Names appear only on a computer that has your class list. Anywhere else, students show as codes until you click **Load class list file**. If a student submitted more than once, you choose whether to count their latest, first or best attempt. Hover over a ✗ to see what the student typed. **Download CSV** gives you everything as a spreadsheet.

## What ends up in your Google Sheet

- **Tasks**: one row per task, holding the answer key.
- **Codes**: each student code, its class, and whether it's still active. **No names.**
- **Responses**: one row per submission, holding the student code and raw answers.
- **HW – (task title)**: a readable sheet for each task, with one row per submission and *answer / ✓* columns for each question, listed by code. This sheet keeps the marks from the moment each student submitted. The results page always uses the latest answer key.

## Good to know

- **Student codes.** Codes are random, 7 characters long, with no look-alike letters such as 0/O or 1/I. They can't be guessed from a name or from other students' codes, and made-up codes are rejected. A student could only submit as someone else if they were given that student's code. If that happens, give the student a new code.
- **Shared devices.** The student page doesn't remember who signed in once the browser is closed. Saved answers in progress come back only for the same code, and are deleted from the device on submit.
- **Answers are protected.** The answer key never reaches the student's browser. Marking happens in your Apps Script.
- **Privacy.** Your Google account holds codes, classes and answers, but no names. Codes you can match back to names still count as personal information, so check with your school before using this with a class. In Victorian government schools, ask whether a privacy impact assessment is needed.
- **Copyright.** Only upload worksheets you're allowed to share with your class: your own, free or openly licensed sheets, or published material whose licence covers giving copies to a class. A single licence for one student's own copy doesn't cover this.
- **Updating the Apps Script.** If you change `Code.gs` later, go to **Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy**. Otherwise the old code keeps running. The URL stays the same.
- **PDF size.** Keep PDFs under about 20 MB. Scanned worksheets work fine, since boxes are placed by hand.
- Students' answers are saved on their device as they work, so they can close the tab and come back on the same device.
