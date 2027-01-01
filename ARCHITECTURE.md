# Nuvio-Polska · jak działa aplikacja

## Od tytułu do odtwarzacza

1. Nuvio czyta `manifest.json`, ładuje wskazane skrypty i wywołuje `getStreams` dla wybranego materiału.
2. [TVP](providers/tvpvod.js) rozpoznaje metadane, ocenia zgodność tytułu, roku, sezonu i odcinka oraz sprawdza playlisty. Może ponowić pobranie wygasłego adresu.
3. [Player](providers/player.js) korzysta z klucza TMDB udostępnionego przez hosta. Przy nieobsługiwanych warunkach dostępu zwraca pustą listę i kod. `onSettings` dostarcza informacje.
4. Host decyduje o uruchomieniu, wariancie jakości i historii. Dostawcy nie prowadzą własnego katalogu tytułów.

## Granice testów

Skrypty z katalogu `tests` uruchamiają kod z kontrolowanymi odpowiedziami. Panel ustawień, komunikacja z usługą i odtwarzacz urządzenia wymagają niezależnej weryfikacji.
