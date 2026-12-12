# Tailor

Tailor rewrites your resume for one job without changing its formatting.

**Try it online:** https://tailor-o73x.onrender.com (free sample mode with example AI results. The first load can take about a minute while the free server wakes up.)

You upload your Word resume and paste a job description. Four AI agents work with you to:

- rate how well you fit the job
- ask about your gaps
- rewrite your bullets honestly
- add a job you forgot to list

You approve or reject every change. Then you download a Word file that looks exactly like your original.

Tailor never invents facts. Every claim must come from your resume or from what you tell it, and a Reviewer agent checks this before you see anything.

---

## Run it on your computer

### 1. Install Node.js

You need **Node.js 22.9 or newer**. Check with:

```bash
node --version
```

If it's missing or older, download the LTS version from [nodejs.org](https://nodejs.org).

### 2. Get the code and install

```bash
git clone <this-repo-url>
cd Tailor
npm install
```

### 3. Add your API key (optional)

Tailor uses Claude, made by Anthropic. You need **your own** API key:

1. Make an account at [console.anthropic.com](https://console.anthropic.com).
2. Add a few dollars of credit under **Billing**. Each run uses a small amount of it.
3. Go to **API Keys** and create a key.
4. In the Tailor folder, copy the example settings file:
   ```bash
   cp .env.example .env
   ```
5. Open `.env` and paste your key after `ANTHROPIC_API_KEY=`, with no spaces and no quotes.

`.env` is in `.gitignore`, so your key is never uploaded to GitHub.

**No key? You can still try it.** Without a key, Tailor runs in **sample mode**. Every step works, but the agents give practice answers instead of real AI answers. A "Sample mode" label shows on the page so you know. You can also force sample mode with a key by setting `USE_SAMPLE=true` in `.env`.

### 4. Start it

```bash
npm start
```

Open **http://localhost:3000** in Chrome. Voice input works in Chrome and Safari. To stop the app, press `Ctrl + C` in the terminal.

---

## How to use it

1. **Upload and paste.** Choose your resume as a Word file (`.docx`) and paste the full job description. Click **Check my fit**.
   - No resume handy? Use **`sample-resume.docx`** in this folder. It's a made-up person (Jordan Rivera) in the format Tailor expects.
2. **See your fit.** You get a score out of 100, how each part was scored, and questions about your gaps. Then choose **Tailor my resume** or **Skip this job**.
3. **Add context.** Answer the gap questions by talking or typing:
   - For a detail about a job on your resume, name the job first: `At Brightline Bank: I ran weekly sprint planning.`
   - For a job that isn't on your resume, say it's a new role and give the company, title, dates and what you did.
   - **Re-check my fit** re-scores you with your answers and explains what changed.
4. **Review.** Three columns:
   - **Stronger current bullets:** accept, edit or reject each rewrite, or click **Ask for changes**.
   - **New bullets for current jobs:** details you gave about jobs already on your resume.
   - **New job:** a job from your answers, with all its bullets together. Add or remove bullets, add details, then **Add this job** or **Don't add it**. You can also add or swap a job yourself.
5. **Download.** You get a Word file with your formatting kept. For a PDF, open it in Word and use **File → Save as PDF**.

---

## How it works

**The four agents** are the same Claude model, each with its own instructions. You can find them in `agents/`.

| Agent | Job |
|---|---|
| **Fit Assessor** | Rates the resume against the job in six categories, quotes evidence, and asks about gaps |
| **Rewriter** | Rewrites bullets using the job's words. It only uses facts from your resume and your answers. |
| **Reviewer** | Fact-checks every rewrite and sends back anything made up. The Rewriter fixes it, for up to 3 rounds. |
| **Job Writer** | Writes bullets for a job you're adding, in the same style as your other bullets |

**The fit score** is calculated in code, not by the AI, so it's consistent. The weights are in `lib/score.js`:
- technical skills 30%
- experience 25%
- domain 15%
- soft skills 15%
- preferred skills 10%
- education 5%

**The Word file** is edited in place (`lib/docx.js`). Tailor swaps the words inside your existing bullets and copies an existing job's layout for a new job. That's why fonts, spacing and bullets stay the same.

### Files

```
server.js          the backend: receives requests from the page, runs the agents
lib/pipeline.js    the order the agents run in (the rewriter ⇄ reviewer loop)
lib/ai.js          calls the Claude API, or switches to sample mode
lib/score.js       turns ratings into the fit percentage
lib/docx.js        reads and edits the Word file
agents/            the four agents and their instructions
public/            the web page (HTML, CSS, JavaScript)
test/              terminal tests, no browser needed
sample-resume.docx a made-up resume to try Tailor with
```

### Terminal tests

```bash
npm run test-docx -- "/path/to/your resume.docx"     # reads bullets, saves an edited copy in output/
npm run test-agents -- "/path/to/your resume.docx"   # runs all the agents and prints each step
```

---

## Limits

- Only Word files (`.docx`) are supported. To use a PDF resume, save it as Word first.
- Your resume should be laid out like `sample-resume.docx`: company line, then title and dates, then bullets.
- Bullets must be real Word bullet points, not typed dashes.
- Adding or swapping a job needs a section heading that contains "Experience" and uses Word's **Heading 1** style.
- You can add one new job per download.
