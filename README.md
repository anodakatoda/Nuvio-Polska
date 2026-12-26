# TVP VOD PL — Nuvio

Provider TVP VOD dla lokalnych scraperów Nuvio.

## Działanie

- Gdy otworzysz film lub odcinek serialu w Nuvio, scraper pobiera tytuł z oficjalnego API TMDB (z awaryjnym odczytem publicznej strony TMDB).
- Wyszukuje dokładnie pasujący tytuł w katalogu TVP VOD.
- Dla seriali pobiera metadane serialu, listę sezonów i odcinki, a następnie wybiera odcinek odpowiadający sezonowi i numerowi odcinka w Nuvio.
- Dla wybranej pozycji pobiera playlistę i zwraca dostępne publiczne źródła HLS jako pozycje do wyboru w wynikach źródeł Nuvio.

To jest **lokalny scraper źródeł**, a nie osobny katalog/metadane na ekranie głównym. Nie dodaje własnych kart seriali ani filmów do katalogu Nuvio. Jego zadaniem jest dostarczyć źródła TVP dla tytułu, który użytkownik już otworzył.

## Instalacja

1. W Nuvio otwórz **Ustawienia → Wtyczki / Plugins**.
2. Dodaj adres repozytorium:
   `https://raw.githubusercontent.com/anodakatoda/Nuvio-TV-P-VOD-PL/main/manifest.json`
3. Odśwież repozytorium.
4. Włącz scraper **TVP VOD PL**.

Scraper jest domyślnie włączony w manifeście. Nuvio może zachować lokalny stan wyłączenia zapisany wcześniej; w takim przypadku usuń repozytorium i dodaj je ponownie.

## Ograniczenia i prywatność

- Nie korzysta z Torbox, debrid, torrentów ani płatnych kont.
- Nie obchodzi DRM, logowania, płatności ani blokad regionalnych.
- Zwraca wyłącznie adresy HTTPS HLS otrzymane z playlisty TVP.
- Dostępność materiałów zależy od aktualnego katalogu i uprawnień TVP.
- Dopasowanie tytułu jest celowo ścisłe, aby ograniczyć błędne wyniki.
- TVP nie gwarantuje stabilności niepublicznego API; zmiana API może wymagać aktualizacji.

## Status testów

- [x] Poprawność składni JavaScript.
- [x] Test przepływu film/serial na kontrolowanych, przykładowych odpowiedziach API.
- [ ] Test połączenia z API TVP z urządzenia (logi diagnostyczne zapisują etap i przyczynę pustego wyniku).
- [ ] Test rzeczywistego odtwarzania w Nuvio 1.2.0-beta.10.

Wersja 1.2.2: poprawiono parametry języka/platformy w zapytaniach o seriale, sezony i odcinki; pobieranie tytułu preferuje TMDB API zamiast parsowania strony HTML.\n\nWersja 1.2.3: dodano kontrolowane dopasowanie wariantów tytułów z końcówką „.pl” (np. „Rodzinka” / „Rodzinka.pl”) oraz diagnostykę tytułów zwracanych przez wyszukiwarkę TVP.

Test kontrolowany nie potwierdza dostępności API ani odtwarzania rzeczywistych materiałów.
