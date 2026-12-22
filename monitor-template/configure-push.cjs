// Run on a trusted computer where the private monitor's GitHub CLI is authenticated.
const { generateKeyPairSync } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { generateVAPIDKeys } = require('web-push');

const repository = 'yo-shi99/local-trading-journal-monitor';
try {
  const repo=JSON.parse(execFileSync('gh',['api','repos/'+repository],{encoding:'utf8'}));
  if (repo.full_name!==repository || repo.private!==true) throw new Error();
  const existing=JSON.parse(execFileSync('gh',['secret','list','--repo',repository,'--json','name'],{encoding:'utf8'}));
  if (existing.some(({name})=>name.startsWith('MARKET_PUSH_'))) {
    console.error('既存のWeb Push Secretsがあります。鍵を置き換える前に既存端末の再登録手順を確認してください。');
    process.exitCode=1;
  } else {
    const {publicKey, privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,
      publicKeyEncoding:{type:'spki',format:'der'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});
    const vapid=generateVAPIDKeys();
    for(const [name,value] of Object.entries({
      MARKET_PUSH_ENVELOPE_KEY:privateKey, MARKET_PUSH_VAPID_PUBLIC:vapid.publicKey,
      MARKET_PUSH_VAPID_PRIVATE:vapid.privateKey,
    })) execFileSync('gh',['secret','set',name,'--repo',repository],{input:value,stdio:['pipe','pipe','pipe']});
    console.log(JSON.stringify({vapid:vapid.publicKey, envelope:publicKey.toString('base64url')}));
  }
} catch {
  console.error('Secretsの登録に失敗しました。権限と、部分的に作成されたSecretsの有無を確認してください。');
  process.exitCode=1;
}
