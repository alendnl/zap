# Turn the new judge off

New code then runs on the old executor again. No build is needed, and it takes about a minute.

## 1. Turn it off

```bash
gcloud run services update zap-api --project=zap-platform-prod --region=asia-south1 \
  --update-env-vars=JUDGE_V2_ENABLED=false,JUDGE_V2_QA_ENABLED=false
```

Only for the lower database: leave out `JUDGE_V2_ENABLED=false`.

## 2. Check it

```bash
gcloud run services describe zap-api --project=zap-platform-prod --region=asia-south1 \
  --format='value(spec.template.spec.containers[0].env)' | tr ';' '\n' | grep JUDGE_V2
```

Both must be `false`. Then submit something: its id must appear in the log of the old executor
(`zap-ops gcp logs --service executor --search <id>`). If a deploy was running in GitHub at that moment, check again
when it has ended: it may have read the switch just before you changed it.

## 3. Submissions that the new judge already has

They stay with it, are tried again and usually finish. The switch counts only for new ones. If the judge itself does
harm, stop its queue. The jobs wait in it, and nothing is lost:

```bash
.agents/skills/project-operations/scripts/zap-ops gcp queue-state zap-judge pause --confirm-prod
.agents/skills/project-operations/scripts/zap-ops gcp queue-state zap-judge resume --confirm-prod   # later
```

A submission that waits more than 4 hours is marked "System error, please submit again".

## 4. Write it down in the pipeline

Set `JUDGE_V2_ENABLED` and `JUDGE_V2_QA_ENABLED` to `"false"` in `.github/workflows/ci.yml` and push. There is no hurry:
**a deploy does not turn a switch on again that was turned off by hand.** It keeps the live value and shows a warning,
until `ci.yml` and the live value are the same.

## Turn it on again

If `ci.yml` says `"false"`: set it to `"true"` and push. If it still says `"true"`: run the command of step 1 with `true`.

## Other cases

- **Only the newest version of the judge is bad:** keep the switch on and send the requests to the version before it.

  ```bash
  gcloud run revisions list --service=zap-judge --project=zap-platform-prod --region=asia-south1
  gcloud run services update-traffic zap-judge --project=zap-platform-prod --region=asia-south1 --to-revisions=<name>=100
  ```

  The same for `zap-judge-play`. Until this is undone with `--to-latest`, a deploy of the backend stops with an error
  before it changes the API. Push the fixed judge, then run `--to-latest`, then start the failed run again.
- **Big tests:** leave `TEST_STORAGE_ENABLED` alone. Both judges read them. Never remove `TEST_STORAGE_BUCKET`, and never
  go back to a version of the API or the executor from before big tests (task 7): it sees them as empty.
