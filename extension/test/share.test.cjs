const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {uploadRevision} = require('../../dist/share-project');

test('bind the returned link to the exact upload and project', async () => {
  const project = '00112233-0000-4000-8000-012345678901';
  const body = '{"snapshot":{}}';
  const revision = createHash('sha256').update(body).digest('hex');
  const account = {origin:'https://api.gimlelabs.com',key:'test'};
  const fake = async (url, opts) => {
    assert.equal(opts.redirect,'error');
    assert.equal(opts.body,body);
    assert.equal(url,account.origin+'/v1/odin/projects/'+project+'/notebooks');
    return Response.json({revision},{status:201});
  };
  assert.equal(await uploadRevision(account,project,body,fake),
    'https://app.gimlelabs.com/account/odin/projects/'+project+'/notebooks/'+revision);
  await assert.rejects(uploadRevision(account,project,body,async()=>Response.json({revision:'wrong'},{status:201})));
  await assert.rejects(uploadRevision(account,'../bad',body,fake));
});
