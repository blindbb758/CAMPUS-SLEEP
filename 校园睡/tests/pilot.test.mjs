import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPilotStore } from '../pilot-store.mjs';

test('shared Tree Hollow store keeps posts, replies, hugs, reports and moderation consistent', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'campus-sleep-pilot-'));
  const store = createPilotStore(path.join(dir, 'test.sqlite'));
  try {
    const author = store.createUser('token-hash-author', 'zh');
    const friend = store.createUser('token-hash-friend', 'en');
    assert.notEqual(author.alias, friend.alias);
    assert.equal(store.findUserByTokenHash('token-hash-author').id, author.id);
    assert.equal(store.findUserByTokenHash('not-a-token'), null);

    const post = store.createPost(author.id, 'study', '今天复习得有点累，想在这里放一会儿心事。');
    let friendView = store.listPosts(friend.id);
    assert.equal(friendView.length, 1);
    assert.equal(friendView[0].isMine, false);
    assert.equal(friendView[0].alias, author.alias);
    assert.equal(friendView[0].hugCount, 0);

    assert.equal(store.addHug(author.id, post.id).error, 'cannot_hug_own');
    assert.deepEqual(store.addHug(friend.id, post.id), { hugCount: 1, huggedByMe: true });
    assert.deepEqual(store.addHug(friend.id, post.id), { hugCount: 1, huggedByMe: true });
    assert.equal(store.createReply(friend.id, post.id, '抱抱你，累了就歇一会儿。').error, undefined);
    assert.equal(store.createReply(author.id, post.id, '自己回复自己').error, 'cannot_reply_to_own');

    const authorView = store.listPosts(author.id)[0];
    assert.equal(authorView.isMine, true);
    assert.equal(authorView.huggedByMe, false);
    assert.equal(authorView.hugCount, 1);
    assert.equal(authorView.replies.length, 1);
    assert.equal(authorView.replies[0].isMine, false);
    assert.equal(authorView.replies[0].alias, friend.alias);

    const report = store.addReport(friend.id, 'post', post.id, 'other', '联调测试');
    assert.equal(report.reported, true);
    const reports = store.listReports();
    assert.equal(reports.length, 1);
    assert.equal(reports[0].content, '今天复习得有点累，想在这里放一会儿心事。');
    assert.equal(store.addReport(author.id, 'post', post.id, 'spam').error, 'cannot_report_own');

    assert.equal(store.moderatePost(post.id, 'hide'), true);
    assert.equal(store.listPosts(friend.id).length, 0);
    assert.equal(store.moderatePost(post.id, 'restore'), true);
    assert.equal(store.listPosts(friend.id).length, 1);

    const ownReplyId = store.listPosts(friend.id)[0].replies[0].id;
    assert.equal(store.deleteReply(author.id, ownReplyId), false);
    assert.equal(store.deleteReply(friend.id, ownReplyId), true);
    assert.equal(store.listPosts(author.id)[0].replies.length, 0);
    assert.equal(store.deletePost(friend.id, post.id), false);
    assert.equal(store.deletePost(author.id, post.id), true);
    assert.equal(store.listPosts(author.id).length, 0);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});
