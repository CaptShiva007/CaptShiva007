// Pulls public GitHub numbers for the profile cards into profile/data/github.json.
// Needs GITHUB_TOKEN (the GitHub Actions built-in token is enough).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(await fs.readFile(path.join(ROOT, 'config.json'), 'utf8'));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('No GITHUB_TOKEN set: skipping fetch. The cards will use sample data.');
  process.exit(0);
}

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'profile-cards',
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
  const json = await res.json();
  if (json.errors) throw new Error(JSON.stringify(json.errors));
  return json.data;
}

const USER_Q = `query($login:String!){
  user(login:$login){
    followers{ totalCount }
    pullRequests{ totalCount }
    issues{ totalCount }
    contributionsCollection{
      totalCommitContributions
      restrictedContributionsCount
      contributionCalendar{
        totalContributions
        weeks{ contributionDays{ date contributionCount } }
      }
    }
  }
}`;

const REPO_Q = `query($login:String!, $after:String){
  user(login:$login){
    repositories(ownerAffiliations:OWNER, isFork:false, first:100, after:$after){
      totalCount
      pageInfo{ hasNextPage endCursor }
      nodes{
        name
        stargazerCount
        primaryLanguage{ name color }
        languages(first:20, orderBy:{field:SIZE, direction:DESC}){ edges{ size node{ name color } } }
      }
    }
  }
}`;

const login = cfg.username;
const u = (await gql(USER_Q, { login })).user;
if (!u) throw new Error(`User ${login} not found`);

const repos = [];
let after = null;
let totalRepos = 0;
do {
  const r = (await gql(REPO_Q, { login, after })).user.repositories;
  totalRepos = r.totalCount;
  repos.push(...r.nodes);
  after = r.pageInfo.hasNextPage ? r.pageInfo.endCursor : null;
} while (after);

const langs = {};
for (const repo of repos) {
  for (const e of repo.languages.edges) {
    langs[e.node.name] ??= { bytes: 0, color: e.node.color };
    langs[e.node.name].bytes += e.size;
  }
}

const cc = u.contributionsCollection;
const days = cc.contributionCalendar.weeks.flatMap((w) => w.contributionDays)
  .map((d) => ({ date: d.date, count: d.contributionCount }));

const data = {
  fetchedAt: new Date().toISOString(),
  stats: {
    commits: cc.totalCommitContributions + cc.restrictedContributionsCount,
    prs: u.pullRequests.totalCount,
    issues: u.issues.totalCount,
    stars: repos.reduce((s, r) => s + r.stargazerCount, 0),
    repos: totalRepos,
    followers: u.followers.totalCount,
  },
  totalContributions: cc.contributionCalendar.totalContributions,
  calendar: days,
  languages: Object.entries(langs)
    .map(([name, v]) => ({ name, bytes: v.bytes, color: v.color }))
    .sort((a, b) => b.bytes - a.bytes),
  repos: Object.fromEntries(repos.map((r) => [r.name, {
    language: r.primaryLanguage?.name ?? null,
    stars: r.stargazerCount,
  }])),
};

await fs.mkdir(path.join(ROOT, 'data'), { recursive: true });
await fs.writeFile(path.join(ROOT, 'data', 'github.json'), JSON.stringify(data, null, 2));
console.log(`Saved profile/data/github.json: ${data.totalContributions} contributions, ${totalRepos} repos.`);
