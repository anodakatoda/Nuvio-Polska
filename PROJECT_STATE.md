# Nuvio-Polska · stan projektu

1 stycznia 2027 · gałąź `main` · [rewizja bazowa f5e6c303](https://github.com/anodakatoda/Nuvio-Polska/commit/f5e6c303a1d34451e45302488ea3c73695705d91)

Manifest 2.9.0 udostępnia TVP VOD PL 2.7.1 i eksperymentalny Player.pl 0.1.1. Zachowano oba skrypty, manifest i istniejące ustawienia automatyzacji. Prace dotyczą gałęzi `main`.

Player.pl nie obsługuje konta ani licencji DRM. Do potwierdzenia pozostaje rzeczywiste odtwarzanie publicznego materiału. Zgłoszenia o numeracji TVP wymagają kontroli w aplikacji.

## Weryfikacja

76/76 testów Node oraz 109/109 prób audytu TVP zgodnych z oczekiwaniami. Użyto kontrolowanych odpowiedzi. Nie uruchomiono Nuvio na telefonie ani Android TV. [Procedura i ograniczenia](TESTS.md)

## Od czego wznowić

Na obu urządzeniach wybierz to samo wydanie serialu i potwierdź zgodność odcinka z opisem na przykładzie „Rodzinka.pl” S19E05. Oddziel brak dopasowania od braku dostępnego HLS. Dla Player.pl zapisz sam kod diagnostyczny i etap, na którym zakończyła się próba.

Porównaj bieżący stan z tym punktem przez `git log -5 --oneline` i `git status --short --branch`. Sprawdź późniejsze zmiany przed edycją. [Kolejka prac](TASKS.md)
