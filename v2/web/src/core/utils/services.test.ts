import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hasServiceInfo, serviceLink, serviceMessage } from './services.ts';

describe('the explanation of a service', () => {
  it('is offered only when there is one', () => {
    assert.equal(hasServiceInfo({ name: 'x', description: ' ', link: null }), false);
    assert.equal(hasServiceInfo(undefined), false);
    assert.equal(hasServiceInfo({ name: 'x', description: 'شرح' }), true);
    assert.equal(hasServiceInfo({ name: 'x', link: 'https://a.com' }), true);
  });

  it('becomes a message without empty parts', () => {
    assert.equal(serviceMessage({ name: 'تأشيرة', description: ' سطر\nآخر ', link: 'https://a.com' }), 'تأشيرة\n\nسطر\nآخر\n\nhttps://a.com');
    assert.equal(serviceMessage({ name: 'تأشيرة', link: 'https://a.com' }), 'تأشيرة\n\nhttps://a.com');
  });

  it('takes a link as people type it, and only links to pages', () => {
    assert.equal(serviceLink(' halagr.com/visa '), 'https://halagr.com/visa');
    assert.equal(serviceLink('http://halagr.com'), 'http://halagr.com');
    assert.equal(serviceLink('halagr.com:8080/a'), 'https://halagr.com:8080/a');
    for (const wrong of ['javascript:alert(1)', 'mailto:a@b.com', 'hello', 'a b.com', 'https://']) assert.equal(serviceLink(wrong), null, wrong);
  });
});
