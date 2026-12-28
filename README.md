# TVP VOD PL — Nuvio

Lokalny scraper źródeł TVP VOD dla Nuvio. Po wybraniu filmu lub odcinka serialu wyszukuje odpowiadający mu publicznie dostępny materiał TVP i zwraca adresy odtwarzania HLS.

## Funkcje

- Obsługa filmów i seriali, w tym produkcji dokumentalnych, spektakli, programów i animacji, jeśli Nuvio przekazuje zgodne metadane.
- Identyfikatory TMDB oraz rozpoznawanie IMDb przez TMDB, jeśli Nuvio przekaże taki identyfikator i udostępni klucz API. Wtyczka nie wymaga wpisywania własnego klucza.
- Wyszukiwanie po polskim tytule z TMDB. Gdy brakuje dopasowania lub wyniki mają inny rok, wtyczka może sprawdzić tytuł oryginalny i polskie tytuły alternatywne z TMDB (łącznie do trzech zapytań tytułowych).
- Przy braku wyników wtyczka może uprościć interpunkcję zapytania. Po wyszukaniu nadal porównuje pełne tytuły.
- Sprawdzanie do ośmiu stron wyników dla każdego zapytania, jeśli TVP informuje o kolejnych stronach.
- Przy zbyt dużej liczbie wyników dla filmu wtyczka zawęża zapytanie o rok i ponownie sprawdza tytuł oraz rok w danych TVP.
- Weryfikacja roku produkcji filmu i rozstrzyganie niejednoznacznych wyników seriali.
- Dopasowywanie sezonów i odcinków na podstawie dostępnych danych TVP oraz oznaczeń w tytułach.
- Dla zbiorczych list odcinków wtyczka oblicza numer ciągły z liczby odcinków poprzednich sezonów w TMDB, pomijając odcinki specjalne. Rozbieżności między bazami nadal mogą wpływać na wynik.
- Sprawdzanie playlist HLS. Dla źródła adaptacyjnego wtyczka sprawdza do trzech wariantów, zaczynając od najwyższej podanej rozdzielczości, i wymaga przynajmniej jednej poprawnej playlisty.
- Preferowanie playlisty HLS Adaptive, a następnie źródeł o stałej jakości od najwyższej do najniższej.
- Ponawianie wybranych przejściowych błędów sieciowych.
- Jeśli adres HLS wygasł (HTTP 410) lub serwer zgłasza zmianę IP, wtyczka może raz poprosić TVP o nowy adres. Zwykła odmowa dostępu kończy próbę.
- Diagnostyka działania w logach.
- Automatyczne testy uruchamiane przez GitHub Actions.

## Odtwarzanie i bezpieczeństwo

- Scraper zwraca źródła HTTPS w formacie HLS (m3u8).
- Jeśli dostępna jest główna playlista adaptacyjna, jest zwracana jako preferowane źródło. Dobór jakości zależy od możliwości playera Nuvio.
- Rozpoznane źródła chronione DRM są odrzucane.
- Scraper nie obchodzi DRM, logowania, płatności ani ograniczeń regionalnych.
- Nie pobiera ani nie rozpowszechnia kopii materiałów.

## Ograniczenia

- To dostawca źródeł odtwarzania, a nie katalog TVP VOD. Nie tworzy osobnych katalogów filmów, dokumentów, seriali ani programów w Nuvio.
- Nie jest niezależnym dostawcą metadanych. Nuvio przekazuje identyfikator TMDB, typ materiału i numery odcinka oraz sezonu. Wtyczka pobiera tytuł i rok z TMDB. Bez klucza API udostępnionego przez aplikację próbuje odczytać publiczną stronę TMDB bez dodatkowych aliasów. Sam link do TVP nie tworzy pozycji w katalogu Nuvio.
- Ścisłe dopasowanie ogranicza ryzyko wskazania niewłaściwego materiału. Tytuły o różnych polskich i oryginalnych nazwach mogą nie zostać dopasowane.
- Jeśli dane TVP nie pozwalają jednoznacznie ustalić sezonu lub odcinka, scraper może nie zwrócić źródła zamiast wybierać niewłaściwy materiał.
- Wykorzystywane API TVP nie jest gwarantowanym, stabilnym API publicznym i może ulec zmianie.
- Wtyczka sprawdza playlisty. Segmenty obrazu i dźwięku pobiera odtwarzacz Nuvio. Zmiana adresu IP między wyszukiwaniem a odtwarzaniem może spowodować odmowę dostępu.
- Dostępność materiału zależy od aktualnej oferty TVP VOD, odpowiedzi serwisu i kompatybilności playera.

## Instalacja i aktualizacja

Adres manifestu dla Nuvio

https://raw.githubusercontent.com/anodakatoda/Nuvio-TV-P-VOD-PL/refs/heads/main/manifest.json

W Nuvio otwórz **Ustawienia → Wtyczki / Plugins**, dodaj repozytorium za pomocą powyższego adresu manifestu, a następnie włącz **TVP VOD PL**. Przy aktualizacji odśwież repozytorium lub usuń je i dodaj ponownie, jeśli aplikacja nie pobiera nowej konfiguracji.

## Testy

Uruchom testy w katalogu repozytorium poleceniem `node --test tests/tvpvod.test.js`.

GitHub Actions uruchamia je automatycznie po zmianach w repozytorium. Testy obejmują m.in. dopasowywanie tytułów, mapowanie sezonów i odcinków, obsługę źródeł HLS oraz odrzucanie DRM.

Testy korzystają z kontrolowanych metadanych i playlist oraz skróconych odpowiedzi TVP z pliku tests/tvp-sample.json. Plik jest potrzebny tylko do testów. Nie zastępują testów na aktualnym API TVP ani sprawdzenia odtwarzania na urządzeniu z Nuvio.