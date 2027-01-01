# Praca nad Nuvio-Polska

1. Przeczytaj [stan](PROJECT_STATE.md) i [zadania](TASKS.md). Sprawdź gałąź, ostatnie zmiany i lokalne modyfikacje. Zachowaj pracę innych osób.
2. Zachowaj identyfikatory `tvp-vod-pl` i `player-pl` oraz ścieżki z manifestu. Kod dostawcy musi działać w hoście bez modułów Node. Przy zmianie jednego dostawcy uruchom oba zestawy. Nie dodawaj mechanizmów omijania kontroli dostępu.
3. Przed zmianą odtwórz błąd na danych syntetycznych. Pomiń klucze, dane konta, historię oglądania, nagłówki, podpisane adresy HLS i pełne logi.
4. Z katalogu głównego uruchom poniższe polecenia. Po zmianie powtórz je i wykonaj właściwe [próby ręczne](TESTS.md).

```sh
node --test tests/*.test.js
node tests/audyt-tvpvod.cjs
```

Po każdym etapie uaktualnij stan, zadania, testy i historię po polsku. Zapisz datę, rewizję bazową, wynik, ograniczenia i następny krok. Sprawdź `git diff --cached --check` oraz treść zmian. Zapisuj małe, spójne commity. Potwierdź docelowy commit po publikacji. Nie wymuszaj zapisu.

## Wycofanie

Przy regresji przywróć zgodną parę manifestu i skryptów nowym commitem. Sprawdź mechanizm aktualizacji wersji w Nuvio i ponów próbę na obu platformach. Zachowaj adres instalacyjny.
