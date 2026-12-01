import test from 'node:test';
import assert from 'node:assert/strict';

import {
  kakaoRouteLink,
  naverRouteLink,
  openRouteLink,
  routeLinksFor,
  type LinkOpener,
} from './mapLinks';
import type { RouteLink } from '../api/types';

const NAME = '어니언 성수';
const ENCODED = '%EC%96%B4%EB%8B%88%EC%96%B8%20%EC%84%B1%EC%88%98';

test('kakaoRouteLink: 앱 스킴 + 웹 폴백(위도,경도 순)', () => {
  const link = kakaoRouteLink(NAME, 37.5445, 127.0557);
  assert.ok(link);
  assert.equal(link.app, 'kakaomap://route?ep=37.5445,127.0557&by=car');
  assert.equal(link.web, `https://map.kakao.com/link/to/${ENCODED},37.5445,127.0557`);
  assert.equal(link.provider, 'kakao');
});

test('naverRouteLink: 앱 스킴에는 appname, 웹은 경도,위도 순', () => {
  const link = naverRouteLink(NAME, 37.5445, 127.0557);
  assert.ok(link);
  assert.equal(
    link.app,
    `nmap://route/public?dlat=37.5445&dlng=127.0557&dname=${ENCODED}&appname=com.seowoo.pinmap`,
  );
  assert.equal(link.web, `https://map.naver.com/p/directions/-/127.0557,37.5445,${ENCODED},,/-/transit`);
  assert.equal(link.provider, 'naver');
});

test('routeLinksFor: 좌표가 없거나 범위를 벗어나면 null', () => {
  assert.equal(routeLinksFor({ name: NAME, lat: null, lng: 127.0557 }), null);
  assert.equal(routeLinksFor({ name: NAME, lat: 37.5445, lng: null }), null);
  assert.equal(kakaoRouteLink(NAME, Number.NaN, 127.0557), null);
  assert.equal(naverRouteLink(NAME, 999, 127.0557), null);
});

test('routeLinksFor: 두 지도 링크를 함께 준다', () => {
  const links = routeLinksFor({ name: NAME, lat: 37.5445, lng: 127.0557 });
  assert.ok(links);
  assert.ok(links.kakao.app.startsWith('kakaomap://'));
  assert.ok(links.naver.web.startsWith('https://map.naver.com/'));
});

test('이름의 특수문자는 인코딩된다', () => {
  const link = kakaoRouteLink('A&B, Cafe/1', 37.5, 127);
  assert.ok(link);
  assert.ok(link.web.includes('A%26B%2C%20Cafe%2F1'));
  assert.ok(!link.web.split('/to/')[1]?.split(',')[0]?.includes('&'));
});

test('아주 작은 좌표도 지수 표기 없이 그대로 넣는다', () => {
  assert.equal(kakaoRouteLink('적도', 0.0000001, 127)?.app, 'kakaomap://route?ep=0.0000001,127&by=car');
  assert.equal(kakaoRouteLink('제로', 0, 0)?.app, 'kakaomap://route?ep=0,0&by=car');
  assert.equal(naverRouteLink('적도', 0.0000001, 127)?.app.startsWith('nmap://route/public?dlat=0.0000001&'), true);
});

test('openRouteLink: 앱이 있으면 앱으로 열고 웹은 열지 않는다', async () => {
  const opened: string[] = [];
  const opener: LinkOpener = {
    canOpenURL: async () => true,
    openURL: async (url) => {
      opened.push(url);
    },
  };
  const link = kakaoRouteLink(NAME, 37.5, 127) as RouteLink;
  assert.equal(await openRouteLink(link, opener), 'app');
  assert.deepEqual(opened, [link.app]);
});

test('openRouteLink: 앱이 없으면 웹으로 폴백한다', async () => {
  const opened: string[] = [];
  const opener: LinkOpener = {
    canOpenURL: async () => false,
    openURL: async (url) => {
      opened.push(url);
    },
  };
  const link = naverRouteLink(NAME, 37.5, 127) as RouteLink;
  assert.equal(await openRouteLink(link, opener), 'web');
  assert.deepEqual(opened, [link.web]);
});

test('openRouteLink: 앱 실행이 실패하거나 확인이 던져도 웹으로 연다', async () => {
  const opened: string[] = [];
  const failingOpen: LinkOpener = {
    canOpenURL: async () => true,
    openURL: async (url) => {
      if (url.startsWith('nmap://')) throw new Error('no app');
      opened.push(url);
    },
  };
  const link = naverRouteLink(NAME, 37.5, 127) as RouteLink;
  assert.equal(await openRouteLink(link, failingOpen), 'web');

  const throwingCheck: LinkOpener = {
    canOpenURL: async () => {
      throw new Error('scheme not allowed');
    },
    openURL: async (url) => {
      opened.push(url);
    },
  };
  assert.equal(await openRouteLink(link, throwingCheck), 'web');
  assert.deepEqual(opened, [link.web, link.web]);
});
