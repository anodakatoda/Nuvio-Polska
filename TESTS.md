# Nuvio-Polska · weryfikacja

## 1 stycznia 2027

Linux, Node.js 24.24.0, baza `f5e6c303` wraz z bieżącym zestawem plików. Uruchom w katalogu głównym.

```sh
node --test tests/*.test.js
node tests/audyt-tvpvod.cjs
```

76/76 testów Node oraz 109/109 prób audytu TVP zgodnych z oczekiwaniami. Użyto kontrolowanych odpowiedzi. Nie uruchomiono Nuvio na telefonie ani Android TV.

Wcześniejszy zestaw dał 75/75. Nowy `tests/manifest.test.js` ładuje oba skrypty w izolowanych kontekstach Node, porównuje wersję TVP, pliki, formaty i wymagane funkcje. Istniejący workflow `tvpvod-tests.yml` uruchamia pliki `*.test.js` na Node 20 przy push i pull request do `main`. Audyt `.cjs` uruchamia się osobno. Próby obejmują m.in. odpowiedzi błędne, wygasłe adresy i playlisty audio. Nie są losową próbą bieżącej oferty.

## Próby do wykonania

1. Zainstaluj manifest z README. Sprawdź każdy przełącznik osobno i oba razem. Zanotuj wersje Nuvio i dostawców.
2. Sprawdź film, spektakl oraz odcinki S18E10 i S19E05 serialu „Rodzinka.pl”. Porównaj tytuł, numerację i początek treści. Brak w katalogu hosta zapisz oddzielnie.
3. Dla publicznego materiału sprawdź start, dźwięk, przewinięcie i wznowienie. Powtórz po zmianie sieci. Na TV sprawdź obsługę pilotem.
4. Dla niedostępnego materiału Player.pl sprawdź, czy nie ma błędnego źródła lub prośby o hasło.

Przy powtórce zapisz datę, rewizję, wersje środowiska, wynik oczekiwany i faktyczny. Pomiń klucze, dane konta, historię oglądania, nagłówki, podpisane adresy HLS i pełne logi.
