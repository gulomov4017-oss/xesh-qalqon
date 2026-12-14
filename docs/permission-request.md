# Permission request: abuse.ch / Spamhaus

Final text of the request for permission to publish a derived MalwareBazaar
hash list (ToS §7.3). The maintainer sends it personally through the Spamhaus
contact form. Replace the bracketed placeholders before sending.

Until written consent arrives, the public site ships only the synthetic sample
database (see [db-format.md](db-format.md)).

```text
Subject: Permission request: publishing a derived MalwareBazaar hash list (non-commercial student project)

Dear abuse.ch / Spamhaus team,

My name is [Your name], a student at [University]. As a study project I am
building XeshQalqon, a free, open-source (MIT) website that checks files
against known malware hashes entirely inside the visitor's browser. Files are
hashed locally with SHA-256 and are never uploaded; the site has no backend,
no analytics and no accounts. Source: https://github.com/gulomov4017-oss/xesh-qalqon

How I would like to use MalwareBazaar data:
- Fetch the SHA-256 export once per day with my own Auth-Key, from a
  scheduled GitHub Action (well within your stated fetch limits).
- Convert it into a compact binary file that contains only, per sample:
  the SHA-256 digest, the signature/family name and the first-seen date.
  No samples, file names, reporters or other fields.
- Publish that file on the project's GitHub Pages site, where every visitor's
  browser downloads it to compare local file hashes against it.

The project is non-commercial and has no revenue of any kind.

Attribution: every page would credit "Malware hash data: MalwareBazaar by
abuse.ch", with a link to https://bazaar.abuse.ch/, and state that the data
is provided under your Terms of Use. I am happy to use any wording you
prefer.

Section 7.3 of your Terms of Use requires express consent for derivative
works, so I would like to ask:
1. May I publish the derived file described above, as part of this project?
2. Is there a required attribution text or other condition (update
   frequency, time window, removal on request)?

I will remove the published data promptly at your request.

Until I hear from you, the public site ships only a synthetic sample database,
and users can build a database locally with their own Auth-Key.

Thank you for MalwareBazaar and for considering this request.

Kind regards,
[Your name]
[University / course]
```
