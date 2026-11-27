#!/usr/bin/env bash
# Read this miner's record from the Telegraph node and print the fields that matter.
curl -s --max-time 20 https://devnode.telegraphprotocol.com/api/miners/6207 | python3 -c "
import json, sys
m = json.load(sys.stdin)['miner']
for k in ('registration_id', 'slug', 'activation_status', 'supported_intents', 'yaml_url'):
    print(k.ljust(18), m[k])"
