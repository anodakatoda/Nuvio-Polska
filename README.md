# TVP VOD PL — Nuvio

Lokalny scraper źródeł TVP VOD dla Nuvio. Po wybraniu filmu lub odcinka serialu wyszukuje odpowiadający mu publicznie dostępny materiał TVP i zwraca adresy odtwarzania HLS.

## Funkcje

- Obsługa filmów i seriali.
- Pobieranie polskiego tytułu oraz roku premiery z metadanych TMDB.
- Wyszukiwanie materiałów w TVP VOD z dokładnym dopasowaniem tytułu.
- Weryfikacja roku produkcji filmu i rozstrzyganie niejednoznacznych wyników seriali.
- Dopasowywanie sezonów i odcinków na podstawie dostępnych danych TVP oraz oznaczeń w tytułach.
- Zwracanie wszystkich rozpoznanych źródeł HLS.
- Preferowanie playlisty HLS Adaptive, a następnie źródeł o stałej jakości od najwyższej do najniższej.
- Ponawianie wybranych przejściowych błędów sieciowych.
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
- Nie jest niezależnym dostawcą metadanych. Do wyszukiwania wykorzystuje tytuł i rok przekazane przez Nuvio/TMDB.
- Ścisłe dopasowanie ogranicza ryzyko wskazania niewłaściwego materiału. Tytuły o różnych polskich i oryginalnych nazwach mogą nie zostać dopasowane.
- Jeśli dane TVP nie pozwalają jednoznacznie ustalić sezonu lub odcinka, scraper może nie zwrócić źródła zamiast wybierać niewłaściwy materiał.
- Wykorzystywane API TVP nie jest gwarantowanym, stabilnym API publicznym i może ulec zmianie.
- Dostępność materiału zależy od aktualnej oferty TVP VOD, odpowiedzi serwisu i kompatybilności playera.

## Instalacja i aktualizacja

Adres manifestu:

https://raw.githubusercontent.com/anodakatoda/Nuvio-TV-P-VOD-PL/refs/heads/main/manifest.json

W Nuvio otwórz **Ustawienia → Wtyczki / Plugins**, dodaj repozytorium za pomocą powyższego adresu manifestu, a następnie włącz **TVP VOD PL**. Przy aktualizacji odśwież repozytorium lub usuń je i dodaj ponownie, jeśli aplikacja nie pobiera nowej konfiguracji.

## Testy

Testy automatyczne można uruchomić poleceniem:

node --test tests/tvpvod.test.js

GitHub Actions uruchamia je automatycznie po zmianach w repozytorium. Testy obejmują m.in. dopasowywanie tytułów, mapowanie sezonów i odcinków, obsługę źródeł HLS oraz odrzucanie DRM.

Testy automatyczne wykorzystują kontrolowane przykładowe odpowiedzi. Nie zastępują testów na aktualnym API TVP ani sprawdzenia odtwarzania na urządzeniu z Nuvio.