# Nuvio Polska

[Stan prac](PROJECT_STATE.md) · [Zadania](TASKS.md) · [Testy](TESTS.md) · [Znane problemy](KNOWN_ISSUES.md) · [Historia](CHANGELOG.md)

[Architektura](ARCHITECTURE.md) · [Wymagania](REQUIREMENTS.md) · [Decyzje](DECISIONS.md) · [Zasady pracy](AGENTS.md)

**Dla rozwijających wtyczki**. Testy lokalne wymagają Node.js. Pierwsze kroki i osobny audyt TVP opisuje [plan testów](TESTS.md). Wersje dostawców sprawdzisz w [manifeście](manifest.json).


Repozytorium zawiera dwóch dostawców. Każdy dostawca ma własny przełącznik. W ustawieniach wtyczek pozostaw włączone repozytorium i globalną obsługę dostawców. Na liście dostawców przełączaj oddzielnie **TVP VOD PL** i **Player.pl**. Po aktualizacji sprawdź stan obu przełączników.

## Player.pl — wersja eksperymentalna

Wtyczka wyszukuje filmy i odcinki według danych TMDB. Zwraca wyłącznie publiczny HLS, gdy Player pozwala na odtwarzanie bez logowania, płatności, DRM i obowiązkowych reklam obsługiwanych przez własny odtwarzacz. Nie przyjmuje haseł, kodów logowania ani plików cookie. Nie otwiera przeglądarki. Wysyła zapytania do TMDB i Playera. Wymaga klucza TMDB udostępnianego przez Nuvio.

W testach potwierdzono wyszukiwanie i obsługę symulowanego HLS. Nie potwierdzono odtworzenia żadnego rzeczywistego materiału Player.pl. Nawet przy bezpłatnych tytułach lista źródeł może pozostać pusta.

### Status konta i diagnostyka

Na telefonie wersje Nuvio obsługujące ustawienia dostawcy mogą pokazywać panel informacyjny Player.pl. Nie zawiera formularza danych logowania. W Android TV informacje o przyczynie braku źródła znajdują się w logach dostawcy. Pole na hasło nie wystarcza do integracji konta Playera. Wymaga ona autoryzacji aplikacji, bezpiecznego przechowania sesji i zgodnej obsługi odtwarzania na urządzeniu.

Kody diagnostyczne

- `PLAYER_LOGIN_REQUIRED` — konieczna autoryzacja konta.
- `PLAYER_PAYMENT_REQUIRED` — dostęp płatny.
- `PLAYER_ADS_REQUIRED` — wymagana obsługa reklam.
- `PLAYER_DRM_REQUIRED` — wymagana obsługa DRM.
- `PLAYER_ACCESS_DENIED` — odmowa dostępu przez serwis.
- `PLAYER_ACCESS_UNKNOWN` — brak potwierdzenia warunków dostępu.
- `PLAYER_HLS_MISSING` — brak odpowiedniego adresu HLS.

TVP VOD PL pozostaje w niezmienionej wersji 2.7.1.

## TVP VOD PL

Wtyczka wyszukuje publiczne strumienie HLS w TVP VOD po wybraniu filmu lub konkretnego odcinka w Nuvio. Działa na podstawie metadanych tytułu. Przeszukuje pozycje samodzielne i serie bez listy wybranych tytułów. Obejmuje także dokumenty, spektakle, animacje i programy.

## Instalacja na telefonie i Android TV

1. W Nuvio otwórz **Ustawienia → Wtyczki → Dodaj repozytorium**.
2. Wklej adres manifestu.

   ```text
   https://raw.githubusercontent.com/anodakatoda/Nuvio-Polska/main/manifest.json
   ```

3. Włącz dostawców wtyczek globalnie i zaznacz **TVP VOD PL**.
4. Wyszukaj tytuł w Nuvio. Przy serialu wybierz sezon i odcinek. Na liście źródeł wybierz **TVP VOD PL**. Wbudowany odtwarzacz może odtworzyć HLS bez otwierania strony TVP.

Przy przenoszeniu ze starego repozytorium TVP VOD PL zapamiętaj ustawienia dostawców, usuń stary wpis z listy repozytoriów Nuvio i dodaj Nuvio Polska. Identyfikatory dostawców pozostały takie same.

## Co decyduje o dostępności

- Wtyczka dostarcza źródła do pozycji widocznych w Nuvio. Nie dodaje osobnego katalogu TVP. Pozycja, której Nuvio nie potrafi zidentyfikować, może być niedostępna.
- Wtyczka korzysta z identyfikatorów TMDB oraz z IMDb przez TMDB. Korzysta z klucza TMDB udostępnianego przez aplikację. Bez klucza próbuje rozpoznać podstawowy tytuł i rok na publicznej stronie TMDB. Rozpoznawanie IMDb i sprawdzanie dat emisji wymagają dostępu do API TMDB.
- Wyszukiwanie porównuje tytuły i lata produkcji. Przy serialach uwzględnia numerację sezonową i ciągłą. Dla wydań cyklicznych może sprawdzić datę emisji lub numer edycji. Niejednoznaczne dopasowanie może skutkować brakiem źródła.
- Wtyczka preferuje HLS adaptive. Sprawdza do trzech wariantów obrazu, zaczynając od najwyższej rozdzielczości. Gdy wybrany wariant wskazuje osobną grupę audio, sprawdza też domyślną playlistę dźwięku. Jakość podczas oglądania dobiera odtwarzacz.
- Dostęp zależy od aktualnej oferty, praw do emisji, regionu i serwerów TVP. Wtyczka pomija rozpoznane materiały płatne, wymagające konta lub chronione DRM.
- TVP może powiązać adres odtwarzania z adresem IP. Po zmianie sieci ponownie otwórz listę źródeł. Przy komunikacie o zmianie IP lub HTTP 410 wtyczka jednokrotnie prosi o nowy adres odtwarzania.
- Najlepszym sprawdzianem jest odtworzenie konkretnego tytułu. Sam przycisk „Testuj dostawcę” nie sprawdza dostępności całej oferty.

## Prywatność dostawcy TVP VOD PL

GitHub udostępnia kod i manifest. Wtyczka działa na urządzeniu, wysyła zapytania do TMDB i TVP oraz pobiera playlisty z serwerów wideo. Nie wymaga konta wtyczki, nie zapisuje historii oglądania i nie udostępnia jej innym użytkownikom. Historią i funkcją „Kontynuuj oglądanie” zarządza Nuvio. Lokalne logi diagnostyczne mogą zawierać tytuły i numery odcinków.

## Testy

W katalogu repozytorium uruchom polecenia

```sh
node --test tests/*.test.js
node tests/audyt-tvpvod.cjs
```

Testy wykorzystują kontrolowane odpowiedzi i próbki metadanych TVP. Sprawdzają dobór materiału, obsługę błędów oraz analizę playlist. Nie mierzą dostępności bieżącej oferty ani odtwarzania na urządzeniu.
