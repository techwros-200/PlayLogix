import type { ReactNode } from 'react';
import { ArrowLeft, KeyRound, Mail } from 'lucide-react';
import { Link } from 'react-router-dom';

const CONTACT_EMAIL = 'official.rohitsingh22@gmail.com';
const BASE_URL = 'https://playlogix-rohit.duckdns.org/api/integrations/v1';
const ACCESS_MAILTO =
  `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('PlayLogix API access request')}` +
  `&body=${encodeURIComponent('Company / project name:\nUse case:\nExpected monthly request volume:\n')}`;

const createRequest = `{
  "candidate_id": "app-8f3c1b2a",
  "candidate_name": "Ada Lovelace",
  "candidate_email": "ada@example.com",
  "difficulty_level": "medium",
  "dsa_count": 2,
  "aptitude": true,
  "callback_url": "https://hiring.example/webhooks/playlogix"
}`;

const createResponse = `{
  "provider_assessment_id": "plx-<opaque-id>",
  "assessment_link": "https://play-logix.vercel.app/assessment/plx-<opaque-id>"
}`;

const pendingResponse = `{
  "assessment_id": "plx-<opaque-id>",
  "candidate_id": "app-8f3c1b2a",
  "status": "in_progress",
  "integrity_violation_count": 1
}`;

const completedResponse = `{
  "assessment_id": "plx-<opaque-id>",
  "provider_assessment_id": "plx-<opaque-id>",
  "candidate_id": "app-8f3c1b2a",
  "candidate_email": "ada@example.com",
  "status": "completed",
  "score": 90,
  "dsa_score": 100,
  "aptitude_score": 80,
  "summary": "Completed the coding assessment (2/2 problems fully solved). Aptitude section completed.",
  "integrity_violation_count": 1,
  "details": {
    "12": { "problem_title": "Two Sum", "score": 100 },
    "31": { "problem_title": "Merge Intervals", "score": 100 }
  }
}`;

const curlCreate = `curl --fail-with-body \\
  -X POST "$PLAYLOGIX_BASE_URL/assessments" \\
  -H "Authorization: Bearer $PARTNER_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"candidate_id":"app-8f3c1b2a","candidate_name":"Ada Lovelace",
       "candidate_email":"ada@example.com","difficulty_level":"medium",
       "dsa_count":2,"aptitude":true}'`;

const curlResults = `curl --fail-with-body \\
  "$PLAYLOGIX_BASE_URL/assessments/$PROVIDER_ASSESSMENT_ID/results" \\
  -H "Authorization: Bearer $PARTNER_API_KEY"`;

const createFields: [string, string, string, string][] = [
  ['candidate_id', 'string', 'Yes', '1–200 characters. Your own ID for the candidate; echoed back in results.'],
  ['candidate_name', 'string', 'Yes', '1–200 characters.'],
  ['candidate_email', 'string', 'Yes', 'Email of the PlayLogix account that is allowed to take this assessment.'],
  ['difficulty_level', 'string', 'Yes', 'easy, medium or hard (lowercase).'],
  ['dsa_count', 'integer', 'No', '1–10 coding questions. Defaults to 2.'],
  ['aptitude', 'boolean', 'Yes', 'Adds the five-question aptitude section when true.'],
  ['callback_url', 'string', 'No', 'Public HTTPS URL that receives the result webhook. Requires webhook configuration.'],
];

const errors: [string, string, string][] = [
  ['401', 'Missing, invalid, revoked or expired API key', 'Check the key and its expiry.'],
  ['404', 'Unknown assessment ID', 'Check the stored provider_assessment_id.'],
  ['409', 'Assessment already completed or in conflict', 'Do not retry the unchanged request.'],
  ['422', 'Invalid input, invalid callback URL, or not enough published problems', 'Correct the request.'],
  ['429', 'API key reached its request limit', 'Email us to review usage or raise the limit.'],
  ['503', 'Webhook delivery is not configured', 'Contact us.'],
  ['5xx', 'Transient service error', 'Retry reads. Retry a create only if a duplicate assessment is acceptable.'],
];

function Code({ children }: { children: string }) {
  return (
    <pre className="my-3 overflow-x-auto rounded-xl border border-border-subtle bg-bg-base p-4 text-xs leading-relaxed">
      <code>{children}</code>
    </pre>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="mb-10 scroll-mt-6">
      <h2 className="mb-3 text-xl font-semibold">{title}</h2>
      <div className="space-y-3 text-sm leading-relaxed text-text-muted">{children}</div>
    </section>
  );
}

const ic = 'rounded bg-bg-base px-1.5 py-0.5 font-mono text-xs text-text-base';

export function ApiDocsPage() {
  return (
    <main className="min-h-screen bg-bg-base p-5 text-text-base md:p-10">
      <div className="mx-auto max-w-4xl">
        <Link to="/" className="mb-8 flex items-center gap-2 text-text-muted hover:text-text-base">
          <ArrowLeft className="h-4 w-4" /> Home
        </Link>

        <header className="mb-8">
          <h1 className="mb-2 text-3xl font-bold">PlayLogix assessment API</h1>
          <p className="text-text-muted">
            A REST + JSON API for creating coding and aptitude assessments for candidates and pulling their results.
          </p>
        </header>

        <section
          id="get-access"
          className="mb-10 rounded-2xl border border-border-accent bg-bg-panel p-6"
          aria-label="Request API access"
        >
          <div className="flex items-center gap-3">
            <KeyRound className="h-5 w-5 text-accent-primary" />
            <h2 className="text-lg font-semibold">Get API access</h2>
          </div>
          <p className="mt-2 text-sm text-text-muted">
            API keys are issued by hand. To apply, email{' '}
            <a className="font-semibold text-accent-secondary underline" href={ACCESS_MAILTO}>{CONTACT_EMAIL}</a>{' '}
            with your company or project name, your use case and the volume you expect. Each partner gets its own key
            with a request limit and an expiry date.
          </p>
          <a
            href={ACCESS_MAILTO}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-accent-primary px-4 py-2.5 text-sm font-semibold text-white"
          >
            <Mail className="h-4 w-4" /> Email to apply
          </a>
        </section>

        <Section id="overview" title="Overview">
          <p>Base URL:</p>
          <Code>{BASE_URL}</Code>
          <p>
            There is no sandbox environment. Every request sends the key as a Bearer token. Keep the key on your
            server, never in browser code, source control or logs.
          </p>
          <Code>{`Authorization: Bearer <PARTNER_API_KEY>
Accept: application/json
Content-Type: application/json`}</Code>
          <p>
            Errors use the shape <code className={ic}>{`{"detail":"Assessment not found."}`}</code>. Code is judged
            inside PlayLogix; keys give no direct access to the judge.
          </p>
        </Section>

        <Section id="limits" title="Keys, limits and expiry">
          <p>
            Each key has a lifetime request limit and an expiry date. Every authenticated call to{' '}
            <code className={ic}>POST /assessments</code> or <code className={ic}>GET /assessments/&#123;id&#125;/results</code>{' '}
            counts, including calls rejected for invalid data. Candidate actions are not charged to your key. Calls at
            or over the limit return <code className={ic}>429</code>; invalid, revoked or expired keys return{' '}
            <code className={ic}>401</code>. A revoked key cannot be re-enabled; we issue a replacement.
          </p>
        </Section>

        <Section id="create" title="1. Create an assessment">
          <p><code className={ic}>POST /assessments</code></p>
          <Code>{createRequest}</Code>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-text-base">
                <tr><th className="py-2 pr-3">Field</th><th className="pr-3">Type</th><th className="pr-3">Required</th><th>Rules</th></tr>
              </thead>
              <tbody>
                {createFields.map(([name, type, required, rules]) => (
                  <tr key={name} className="border-t border-border-subtle align-top">
                    <td className="py-2 pr-3 font-mono text-text-base">{name}</td>
                    <td className="pr-3">{type}</td>
                    <td className="pr-3">{required}</td>
                    <td>{rules}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Questions rotate: PlayLogix picks the least-assigned published problems at the requested difficulty, and
            the same for the aptitude bank. If there are not enough, the request fails with{' '}
            <code className={ic}>422</code>.
          </p>
          <p>Response (200):</p>
          <Code>{createResponse}</Code>
          <p>
            Send <code className={ic}>assessment_link</code> to the candidate. It acts as a bearer token, so treat it as
            confidential; it works until the candidate finishes. Creating is not idempotent: repeating the request
            creates another assessment, so do not blindly retry a timed-out create. Store each{' '}
            <code className={ic}>provider_assessment_id</code> with your own job and round IDs.
          </p>
          <Code>{curlCreate}</Code>
        </Section>

        <Section id="candidate" title="Candidate experience">
          <p>
            The candidate signs in or registers with the invited, email-verified address; PlayLogix checks it against{' '}
            <code className={ic}>candidate_email</code> and binds that account to the attempt. The assessment runs
            full screen, one coding question at a time with a 30-minute limit per question. If aptitude is included,
            its five questions share one 5-minute limit. Refreshing, switching tabs or leaving full screen is recorded;
            the fifth violation cancels the attempt. These controls detect common interruptions but are not
            high-stakes remote proctoring.
          </p>
          <p>
            Candidates never see their score. You get it from the results endpoint or the webhook. Skipped or
            unattempted questions score zero.
          </p>
        </Section>

        <Section id="results" title="2. Pull results">
          <p><code className={ic}>GET /assessments/&#123;provider_assessment_id&#125;/results</code></p>
          <p>
            Statuses are <code className={ic}>pending</code>, <code className={ic}>in_progress</code>,{' '}
            <code className={ic}>completed</code> and <code className={ic}>cancelled</code>. Pending, active and
            cancelled assessments return a short body with no score:
          </p>
          <Code>{pendingResponse}</Code>
          <p>A completed assessment returns:</p>
          <Code>{completedResponse}</Code>
          <p>
            Scores are integers from 0 to 100. <code className={ic}>dsa_score</code> is the average of the best score per
            question. With aptitude, <code className={ic}>score</code> is the rounded average of{' '}
            <code className={ic}>dsa_score</code> and <code className={ic}>aptitude_score</code>; otherwise it equals{' '}
            <code className={ic}>dsa_score</code>. <code className={ic}>aptitude_score</code> is omitted when aptitude
            was not requested. <code className={ic}>details</code> has one entry per assigned problem, keyed by
            PlayLogix problem ID.
          </p>
          <Code>{curlResults}</Code>
        </Section>

        <Section id="webhook" title="3. Result webhook (optional)">
          <p>
            Pass <code className={ic}>callback_url</code> when creating the assessment. When the candidate finishes,
            PlayLogix POSTs the same JSON as the completed result above:
          </p>
          <Code>{`POST <callback_url>
Content-Type: application/json
X-Playlogix-Secret: <shared secret>`}</Code>
          <p>
            The URL must be HTTPS and resolve to public IP addresses. The shared secret is given to you separately; it
            is a static header, not an HMAC signature, so compare it securely and never log it. PlayLogix retries
            connection failures, <code className={ic}>429</code> and <code className={ic}>5xx</code> up to three times,
            does not follow redirects, and has no durable retry queue. Also poll the results endpoint, and deduplicate
            deliveries by <code className={ic}>provider_assessment_id</code>.
          </p>
        </Section>

        <Section id="errors" title="Errors">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-text-base">
                <tr><th className="py-2 pr-3">HTTP</th><th className="pr-3">Meaning</th><th>What to do</th></tr>
              </thead>
              <tbody>
                {errors.map(([code, meaning, action]) => (
                  <tr key={code} className="border-t border-border-subtle align-top">
                    <td className="py-2 pr-3 font-mono text-text-base">{code}</td>
                    <td className="pr-3">{meaning}</td>
                    <td>{action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            There is no latency SLA. Use sensible timeouts and backoff for reads.
          </p>
        </Section>

        <footer className="border-t border-border-subtle pt-6 text-sm text-text-muted">
          Questions or need a key? Email{' '}
          <a className="font-semibold text-accent-secondary underline" href={ACCESS_MAILTO}>{CONTACT_EMAIL}</a>.
        </footer>
      </div>
    </main>
  );
}
