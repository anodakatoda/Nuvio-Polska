# TVP VOD PL — Nuvio

Lokalny scraper źródeł TVP VOD dla Nuvio. Po otwarciu filmu lub odcinka serialu wyszukuje odpowiadający mu publicznie dostępny materiał TVP i zwraca źródła HLS.

## Zakres działania

- Pobiera polski tytuł i rok premiery z TMDB API; w razie błędu odczytuje je z publicznej strony TMDB.
- Dla filmów weryfikuje rok w metadanych TVP; nie wybiera niejednoznacznych kandydatów bez potwierdzonego roku.
- Zwraca wszystkie poprawne źródła HLS (jak w 2.3.0), sortując master playlist HLS Adaptive na początku, a stałe jakości od najwyższej do najniższej.
- Wyszukuje w TVP VOD i stosuje ścisłe dopasowanie tytułu, z obsługą wariantu kończącego się na `.pl`.
- Dla seriali dopasowuje sezon po jego jawnej numeracji, a odcinek po dostępnych polach numeracji sezonowej lub oznaczeniu w tytule (np. S18E10). Nie wybiera odcinka wyłącznie na podstawie pozycji na liście.
- Obsługuje kilka znanych wariantów struktury odpowiedzi tablicowych API TVP.
- Ponawia raz błędy sieciowe oraz HTTP 408 i 5xx; nie ponawia HTTP 429, aby nie zwiększać obciążenia podczas limitowania.
- Błędy pojedynczego kandydata lub playlisty nie blokują pozostałych dopasowań.
- Zwraca unikalne adresy HTTPS HLS i odrzuca odpowiedzi z rozpoznanymi wskaźnikami DRM.

## Ograniczenia

- To scraper źródeł, nie osobny katalog TVP VOD i nie dostawca metadanych. Nie tworzy kart filmów ani seriali na ekranie głównym Nuvio.
- Wyszukiwanie jest celowo ścisłe. Tytuły o innej nazwie polskiej i oryginalnej mogą nie zostać dopasowane — ogranicza to ryzyko zwrócenia niewłaściwego materiału.
- Jeśli odpowiedź TVP nie zawiera jednoznacznego numeru sezonu lub odcinka, scraper może zwrócić zero źródeł zamiast ryzykować odtworzenie niewłaściwego materiału.
- API TVP używane przez scraper nie jest gwarantowanym, stabilnym API publicznym i może się zmienić.
- Scraper nie obchodzi DRM, logowania, płatności ani ograniczeń regionalnych. Nie pobiera ani nie rozpowszechnia kopii materiałów.

## Instalacja / aktualizacja

Adres manifestu:

`https://raw.githubusercontent.com/anodakatoda/Nuvio-TV-P-VOD-PL/main/manifest.json`

W Nuvio: **Ustawienia → Wtyczki / Plugins** → dodaj lub odśwież repozytorium → włącz **TVP VOD PL**. Jeśli aplikacja zachowała lokalny stan wyłączenia starej wersji, usuń repozytorium i dodaj je ponownie.

## Historia wersji

### 2.6.0
- Naprawiono mapowanie odcinków dla sezonów, w których TVP zwraca pole `number` jako numerację globalną serialu, a nie numer lokalny sezonu.
- Przywrócono bezpieczny, kompatybilny z 2.2.0 fallback: sortowanie odcinków po numerycznym polu TVP `number` i wybór pozycji w obrębie pobranego sezonu. Nie jest używana surowa kolejność odpowiedzi.
- Zachowano pierwszeństwo jawnego pola sezonowego, dopasowanie po numerze i tytule oraz odmowę wyboru przy duplikatach.
- Zachowano wszystkie źródła HLS, z HLS Adaptive na początku i pozostałymi jakościami w kolejności malejącej.
- Nie zmieniono zasad odrzucania DRM ani dopasowywania tytułów.

### 2.5.3
- Przywrócono zwracanie wszystkich poprawnych źródeł HLS zamiast odrzucania ich do jednego adresu. Kolejność: master playlist HLS Adaptive, następnie stałe warianty od najwyższej jakości. To odwraca ryzykowną zmianę z 2.4.0, która ograniczyła wynik do jednego źródła.
- Dodano/zmieniono testy sprawdzające zachowanie wielu źródeł i kolejność adaptive-first.

### 2.5.2
- Zmieniono wybór HLS: scraper sprawdza każdy manifest, również oznaczony jako `1080p` lub inną jakość. Master playlist jest preferowany nad stałymi wariantami, aby zachować adaptacyjny dobór jakości przez player.
- Dodano testy regresyjne dla master playlist oznaczonego etykietą jakości oraz pojedynczego master playlist.

### 2.5.1
- Przywrócono kontekstową obsługę pola `number` jako numeru sezonu wyłącznie w odpowiedzi endpointu listy sezonów TVP; nie zmienia to mapowania numerów odcinków.
- Dodano test regresyjny dla serialu z sezonem oznaczonym polem `number` i tytułem bez numeru.

### 2.5.0
- Pole `number` TVP ma pierwszeństwo przy mapowaniu numeru odcinka; odpowiada to mapowaniu w niezależnym ekstraktorze yt-dlp.
- Usunięto niezweryfikowane pola `number` i `ordinal` z identyfikacji sezonu.
- Rozszerzono odczyt daty premiery serialu z TMDB (`first_air_date`).
- Dodano bezpieczne rozstrzyganie seriali o identycznym tytule po potwierdzonym roku premiery; przy niejednoznacznych danych scraper odmawia wyboru.
- Rozszerzono wykrywanie DRM na zagnieżdżone metadane oraz obsługę kształtów źródeł HLS.
- Wyłączono natychmiastowe ponawianie HTTP 429.

### 2.4.0
- Dodano weryfikację roku filmu na podstawie metadanych TMDB i TVP.
- Ograniczono wynik do jednego najlepszego oznaczonego źródła HLS; manifest adaptacyjny może dobierać jakość w playerze.
- Zmieniono mapowanie odcinków: preferowane są jawne numery odcinka sezonowego.
- Dodano rozpoznawanie numerów odcinków z tytułu, w tym formatu SxxExx.
- Usunięto wybór odcinka wyłącznie na podstawie pozycji na liście; przy niejednoznacznych danych scraper nie podstawia innego odcinka.
- Wzmocniono dopasowanie sezonu, w tym obsługę numeracji rzymskiej i wykrywanie niejednoznacznych sezonów.
- Dodano dokładniejsze komunikaty diagnostyczne dla niejednoznacznych lub brakujących identyfikatorów.


### 2.0.0
- Dodano ponawianie przejściowych błędów sieciowych i HTTP.
- Rozszerzono obsługę znanych struktur odpowiedzi API TVP.
- Rozdzielono błędy pojedynczych kandydatów i playlist, aby nie kasowały pozostałych wyników.
- Uporządkowano wybór odcinka: najpierw pole sezonowe, następnie numer odcinka, na końcu pozycja w liście wybranego sezonu.
- Dodano kontrolę jawnych oznaczeń płatności, deduplikację materiałów i źródeł oraz dokładniejszą diagnostykę.
- Zachowano ścisłe dopasowanie tytułów i wariant `.pl`.

### 1.2.4
- Poprawiono awaryjny wybór odcinka na podstawie pozycji na liście sezonu. Użytkownik potwierdził odtwarzanie m.in. dla Rodzinka.pl, sezon 18, odcinek 10.

## Status weryfikacji 2.6.0 / 2.5.3 / 2.5.2 / 2.5.1 / 2.5.0

- [x] Zgodność mapowania odcinków z 2.2.0: sortowanie po polu TVP `number` jako bezpieczny fallback dla numeracji globalnej.
- [x] Ograniczenie identyfikacji sezonu do jawnych pól i tytułu.
- [x] Obsługa `first_air_date` z TMDB.
- [x] Bezpieczna odmowa wyboru przy niejednoznacznych serialach o identycznym tytule.
- [x] Rekurencyjna kontrola znanych oznaczeń DRM.
- [x] Ranking nieopisanych manifestów HLS na podstawie rozdzielczości i przepływności master playlist.
- [x] Dodano testy regresyjne mockujące kontrakt API (mapowanie `number`, duplikaty, niejednoznaczne seriale, DRM, jakość HLS).
- [ ] Pełne testy regresyjne na danych live API TVP.
- [ ] Test odtwarzania na urządzeniu w Nuvio.

Testy automatyczne uruchamia GitHub Actions (`node --test tests/tvpvod.test.js`) przy push i pull request.

## Status weryfikacji 2.4.0

- [x] Kontrola składni JavaScript.
- [x] Kontrola składni JavaScript po zmianie mapowania sezonów i odcinków.
- [x] Test kontrolowany: lista odcinków w odwrotnej kolejności — wybór po numerze wskazuje właściwy ID.
- [x] Test kontrolowany: duplikat numeru odcinka — scraper odmawia wyboru.
- [x] Test kontrolowany: tytuł w formacie S18E10 — poprawne rozpoznanie odcinka.
- [ ] Test pełnych odpowiedzi aktualnego API TVP dla różnych seriali.
- [ ] Test aktualnego API TVP na żywo.
- [ ] Test odtwarzania na urządzeniu w Nuvio po aktualizacji.

Test kontrolowany używa przykładowych odpowiedzi API i nie zastępuje testu na żywo. Dostępność źródeł zależy od aktualnego katalogu TVP, odpowiedzi API i playera Nuvio.
