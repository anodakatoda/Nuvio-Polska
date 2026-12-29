# Teatr Telewizji w Nuvio

Nieoficjalny projekt dla wersji Nuvio obsługujących lokalne wtyczki JS na telefonie i Android TV. Nie wymaga osobnego APK ani konta w dodatku. Wtyczka nie zbiera historii ani ustawień użytkownika. Nuvio może zapisywać postęp we własnym profilu. GitHub obsługuje żądania plików, a TVP obsługuje grafikę i żądania odtwarzania.

## Jak działa

* Manifest opisuje dwie funkcje. Moduł Dodatki wczytuje katalog i metadane. Moduł Wtyczki wczytuje kod dostawcy. Oba wymagają instalacji w Nuvio. Samo dodanie katalogu nie uruchamia wtyczki.
* Karty korzystają z identyfikatorów tekstowych złożonych z cyfr. Prefiks 9202202 i ośmiocyfrowy numer produktu TVP tworzą własny identyfikator. Nie ma powiązania z TMDB. Nuvio może przekazać identyfikator także innym włączonym dostawcom jako parametr tmdbId. Zgodność z przyszłymi wydaniami Nuvio nie jest gwarantowana.
* Po wyborze karty urządzenie pyta TVP o produkt, sprawdza jego identyfikator, kategorię 202 i ograniczenia dostępu. Pobiera aktualną playlistę na tym samym urządzeniu. HLS ma pierwszeństwo. Przy braku HLS dopuszczalny jest jawny DASH bez DRM. Odtwarzacz otrzymuje bezpośredni adres źródła. Nie ma odsyłaczy do strony TVP, pośrednika w przesyłaniu wideo ani zapisu tymczasowych adresów w repozytorium.
* Odmowa TVP, blokada regionalna, wymagane konto, płatność, wykryte DRM lub błędna lista skutkują brakiem źródła. Dostępność playlisty nie gwarantuje działania każdego segmentu. Zwykła próba „Testuj dostawcę” w Nuvio może dotyczyć innego filmu, więc weryfikuj na karcie tego dodatku.
* Pliki indeksu są wymagane do przeglądania. Wyszukiwanie ze statycznego katalogu obejmuje przygotowane hasła. Pełne tytuły oraz warianty bez polskich znaków mają pierwszeństwo. Dowolny fragment tytułu może nie mieć własnego pliku.
* Półkę można ukryć w ustawieniach katalogów Nuvio. Całość wyłącza się przez dezaktywację dodatku i dostawcy wtyczek. Wersja podstawowego dostawcy TVP VOD PL w katalogu głównym pozostaje niezależna.

## Kontrola wersji

Z głównego katalogu projektu uruchom `node --test tests/teatr.test.cjs`. Generator `node scripts/teatr.mjs` korzysta z kategorii TVP VOD i tworzy pliki tylko w podkatalogach teatr/catalog i teatr/meta. Do sprawdzenia wyniku służy `node tests/teatr-index.cjs`. Generator nie pobiera plików wideo ani plakatów.
