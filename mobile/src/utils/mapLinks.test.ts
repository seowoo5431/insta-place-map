import test from 'node:test';
import assert from 'node:assert/strict';

import {
  kakaoRouteLink,
  naverRouteLink,
  naverPlaceLink,
  openRouteLink,
  routeLinksFor,
  routeLegLinks,
  tmapRouteLink,
  TMAP_ANDROID_STORE,
  TMAP_IOS_STORE,
  type LinkOpener,
} from './mapLinks';
import type { RouteLink } from '../api/types';

const NAME = '어니언 성수';
const ENCODED = '%EC%96%B4%EB%8B%88%EC%96%B8%20%EC%84%B1%EC%88%98';

test('네이버 매장 정보는 공식 매장 주소를 우선하고 그 외 링크는 상호와 주소로 검색한다', () => {
  assert.equal(naverPlaceLink({
    name: NAME, source_url: 'https://m.place.naver.com/restaurant/123/menu?x=1',
  }).web, 'https://m.place.naver.com/restaurant/123/home');
  const search = naverPlaceLink({ name: NAME, address: '서울 성동구', source_url: 'https://place.naver.com.example/restaurant/123' });
  assert.match(search.app, /^nmap:\/\/search\?/);
  assert.equal(new URL(search.app).searchParams.get('query'), '어니언 성수 서울 성동구');
  assert.match(search.web, /^https:\/\/map\.naver\.com\/p\/search\//);
});

test('뜰에식당의 네이버 장소 ID가 확인되면 공식 메뉴 탭을 연다', () => {
  const name = '뜰에식당';
  const address = '대전 대덕구 덕암로 247';
  const category = '맛집';
  const source_url = `https://map.naver.com/p/search/${encodeURIComponent(`${name} ${address}`)}`;
  const place = { name, address, category, source_url };
  assert.equal(naverPlaceLink(place, 'menu').web, source_url);
  assert.equal(naverPlaceLink({ ...place, canonical_place_key: 'naver:16069976' }, 'menu').web,
    'https://m.place.naver.com/restaurant/16069976/menu');
  assert.equal(naverPlaceLink({ ...place, source_url: 'https://m.place.naver.com/restaurant/16069976/photo' }, 'menu').web,
    'https://m.place.naver.com/restaurant/16069976/menu');
  assert.equal(naverPlaceLink({ name, category: '기타', canonical_place_key: 'naver:16069976' }, 'menu').web,
    'https://map.naver.com/p/entry/place/16069976');
});

test('대중교통 구간은 출발지와 도착지를 네이버 대중교통 길찾기에 전달한다', () => {
  const { naver, kakao } = routeLegLinks({ name: '출발', lat: 37.5, lng: 127 }, { name: '도착', lat: 37.6, lng: 127.1 }, 'transit');
  assert.match(naver.app, /^nmap:\/\/route\/public\?/);
  assert.equal(new URL(naver.app).searchParams.get('slat'), '37.5');
  assert.equal(new URL(naver.app).searchParams.get('dlat'), '37.6');
  assert.ok(naver.web.endsWith('/transit'));
  // 카카오맵 길찾기도 대중교통은 `by=publictransit` 이다(도보 foot · 차 car).
  assert.equal(new URL(kakao.app).searchParams.get('by'), 'publictransit');
  assert.equal(new URL(kakao.web).searchParams.get('by'), 'publictransit');
});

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

test('tmapRouteLink: 앱 스킴은 경도·위도 순이고 스토어 폴백을 함께 준다', () => {
  const link = tmapRouteLink(NAME, 36.3275, 127.4273);
  assert.ok(link);
  assert.equal(link.app, `tmap://route?goalx=127.4273&goaly=36.3275&goalname=${ENCODED}`);
  assert.equal(link.web, TMAP_ANDROID_STORE);
  assert.equal(link.ios_store, TMAP_IOS_STORE);
  assert.equal(tmapRouteLink(NAME, null, 127), null);
});

test('routeLinksFor: 네이버·카카오·티맵 세 가지를 함께 준다', () => {
  const links = routeLinksFor({ name: NAME, lat: 37.5445, lng: 127.0557 });
  assert.ok(links?.tmap?.app.startsWith('tmap://route?'));
  assert.equal(links?.naver.provider, 'naver');
  assert.equal(links?.kakao.provider, 'kakao');
});

test('openRouteLink: iOS에서 티맵이 없으면 iOS 스토어로, Android면 플레이스토어로 간다', async () => {
  const opened: string[] = [];
  const opener: LinkOpener = {
    canOpenURL: async () => false,
    openURL: async (url) => { opened.push(url); },
  };
  const link = tmapRouteLink(NAME, 37.5, 127) as RouteLink;
  assert.equal(await openRouteLink(link, opener, 'ios'), 'web');
  assert.equal(await openRouteLink(link, opener, 'android'), 'web');
  assert.deepEqual(opened, [TMAP_IOS_STORE, TMAP_ANDROID_STORE]);
});
