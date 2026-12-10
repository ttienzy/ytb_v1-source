import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PippitAccount } from '../types'
import {
  extractAvatarKey,
  findDuplicateChannelsAcrossAccounts,
  makeChannelSlotKey,
} from './pippitDuplicates.ts'

function makeAccount(partial: Partial<PippitAccount> & { id: string; email: string }): PippitAccount {
  return {
    password: '',
    status: 'active',
    created_at: '2026-12-10T00:00:00Z',
    facebook_pages: [],
    tiktok_channels: [],
    instagram_channels: [],
    ...partial,
  }
}

test('phát hiện đúng Page trùng giữa 2 acc dù khác platform_user_id nội bộ của Pippit', () => {
  const accounts: PippitAccount[] = [
    makeAccount({
      id: 'pip_cgj2',
      email: 'pippit_cgj2@emalupe.com',
      facebook_pages: [
        {
          page_id: '6133862484228',
          page_name: 'Spend Smarter',
          avatar_url: 'https://scontent.xx.fbcdn.net/v/778356548_122095462167454017_6658723115808327488_n.jpg?oh=1',
          status: 'connected',
        },
        {
          page_id: '6133862484484',
          page_name: 'Căn Bếp Nhỏ',
          avatar_url: 'https://scontent.xx.fbcdn.net/v/785946295_1765623001122795_2276086770353276951_n.jpg?oh=AAA',
          status: 'connected',
        },
      ],
    }),
    makeAccount({
      id: 'pip_jztl',
      email: 'pippit_jztl@emalupe.com',
      facebook_pages: [
        {
          page_id: '4047175776004',
          page_name: 'Căn Bếp Nhỏ',
          avatar_url: 'https://scontent.xx.fbcdn.net/v/785946295_1765623001122795_2276086770353276951_n.jpg?oh=BBB',
          status: 'connected',
        },
        {
          page_id: '4098385991940',
          page_name: 'Ẩm Thực Review',
          avatar_url: 'https://scontent.xx.fbcdn.net/v/780471305_122100159219453273_7164375315093613796_n.jpg?oh=CCC',
          status: 'connected',
        },
      ],
      tiktok_channels: [
        {
          channel_id: '4056099954436',
          nickname: 'Căn Bếp Nhỏ', // khác nền tảng TikTok -> không được tính là trùng với Facebook Page
          avatar_url: '',
          status: 'connected',
        },
      ],
    }),
  ]

  const report = findDuplicateChannelsAcrossAccounts(accounts)
  assert.equal(report.groups.length, 1)
  assert.equal(report.groups[0].channelName, 'Căn Bếp Nhỏ')
  assert.deepEqual(report.groups[0].emails, ['pippit_cgj2@emalupe.com', 'pippit_jztl@emalupe.com'])

  const cgj2Dup = report.bySlotKey.get(makeChannelSlotKey('pip_cgj2', 'facebook', '6133862484484'))
  const jztlDup = report.bySlotKey.get(makeChannelSlotKey('pip_jztl', 'facebook', '4047175776004'))
  assert.deepEqual(cgj2Dup?.otherEmails, ['pippit_jztl@emalupe.com'])
  assert.deepEqual(jztlDup?.otherEmails, ['pippit_cgj2@emalupe.com'])

  // Spend Smarter, Ẩm Thực Review và TikTok sora không bị báo trùng
  assert.equal(report.bySlotKey.has(makeChannelSlotKey('pip_cgj2', 'facebook', '6133862484228')), false)
  assert.equal(report.bySlotKey.has(makeChannelSlotKey('pip_jztl', 'facebook', '4098385991940')), false)
  assert.equal(report.bySlotKey.has(makeChannelSlotKey('pip_jztl', 'tiktok', '4056099954436')), false)
})

test('bỏ qua slot trống và ảnh rsrc.php mặc định không gây báo trùng nhầm', () => {
  assert.equal(extractAvatarKey('https://static.xx.fbcdn.net/rsrc.php/v3/yi/r/odA9sNLrE86.jpg'), '')
  const accounts: PippitAccount[] = [
    makeAccount({
      id: 'a1',
      email: 'a1@test.com',
      facebook_pages: [
        { page_id: '1', page_name: 'Page A', avatar_url: 'https://static.xx.fbcdn.net/rsrc.php/v3/default.jpg', status: 'connected' },
        { page_id: '', page_name: 'Slot 2 (Chưa gán Fanpage)', avatar_url: '', status: 'empty' },
      ],
    }),
    makeAccount({
      id: 'a2',
      email: 'a2@test.com',
      facebook_pages: [
        { page_id: '2', page_name: 'Page B', avatar_url: 'https://static.xx.fbcdn.net/rsrc.php/v3/default.jpg', status: 'connected' },
        { page_id: '', page_name: 'Slot 2 (Chưa gán Fanpage)', avatar_url: '', status: 'empty' },
      ],
    }),
  ]
  const report = findDuplicateChannelsAcrossAccounts(accounts)
  assert.equal(report.groups.length, 0)
  assert.equal(report.bySlotKey.size, 0)
})
