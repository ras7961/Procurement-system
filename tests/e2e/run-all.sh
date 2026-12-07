#!/usr/bin/env bash
# Stage 10.1 real-browser verification driver (scratch database only). Requires the app on :3999 and the env from /tmp/env101.sh.
source /tmp/env101.sh; cd "$(dirname "$0")/../.."; export NODE_PATH="$(npm root -g):$PWD/node_modules"
node -e "const {MongoClient}=require('mongodb');(async()=>{const c=await MongoClient.connect(process.env.MONGODB_URI);const d=c.db(process.env.MONGODB_DB_NAME);for(const x of await d.listCollections().toArray()){if(!['users','roles','revoked_tokens'].includes(x.name))await d.collection(x.name).drop()}await c.close()})()"
echo "== tender 1: pipeline"; node tests/e2e/setup-pipeline.cjs | tail -3
MODE=assign node tests/e2e/add-committee.cjs | tail -1
echo "== committee journey"; node tests/e2e/journey-committee.cjs
echo "== award + contract journey"; node tests/e2e/journey-award-contract.cjs
echo "== tender 2: reevaluation"; SUF=b TITLE="Reevaluation tender" IDS=/tmp/pipeline-ids2.json node tests/e2e/setup-pipeline.cjs | tail -2
IDS=/tmp/pipeline-ids2.json MODE=assign node tests/e2e/add-committee.cjs | tail -1
IDS=/tmp/pipeline-ids2.json node tests/e2e/journey-committee.cjs | tail -3
IDS=/tmp/pipeline-ids2.json node tests/e2e/journey-reevaluation.cjs
echo DONE
