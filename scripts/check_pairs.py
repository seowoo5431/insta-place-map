"""Run from the repository root: python -m scripts.check_pairs. No live calls."""
from app.services.extractor import extract_place


def main():
    # Synthetic combinations. Each name and the next line form one unit.
    cases = [
        [('달빛카페', '서울 종로구 달빛로1길 40-37'), ('구름카페', '서울 관악구 구름로14길 71 3층')],
        [('바다횟집', '부산광역시 기장군 일광읍 가상리 51-1'), ('구름식당', '부산광역시 해운대구 가상순환로8번길 78')],
    ]
    failures = 0
    for index, places in enumerate(cases, 1):
        for order, pair in enumerate([places, places[::-1]]):
            text = '\n'.join('📍' + name + '\n' + address for name, address in pair)
            result = extract_place(text=text, allow_network=False, allow_ai=False)
            draft, signals = result['draft'], result['signals']
            name, address = draft.get('name'), draft.get('address')
            crossed = bool(name and address and (name, address) not in pair)
            warned = signals.get('multiple_places') is True
            auto = signals.get('auto_save_match')
            print(f'case={index} reversed={order} crossed={crossed} multi={warned} auto={auto}')
            failures += int(crossed or not warned or auto is not False)
    return int(failures > 0)


if __name__ == '__main__':
    raise SystemExit(main())
