// G1 test fixture: one choice of each kind, and the two broken-state cases.
// Hand-written for the build; not a studio output, never an exemplar.
VAR trust = 0
VAR coin = false
VAR curse = false
-> start

=== start ===
Two doors stand side by side.
* [Take the left door] -> hall
* [Take the right door] -> hall

=== hall ===
A man waits in the hall.
* [Smile] He smiles back. -> court
* [Frown] He frowns back. -> court

=== court ===
The court is quiet.
* [Pay the toll]
    ~ trust = trust + 1
    ~ coin = true
    -> finale
* [Refuse] -> finale

=== finale ===
{trust > 0: He trusts you.|He does not trust you.} {curse: You feel the curse.} #ending:done
-> END
