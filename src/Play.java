import java.util.Arrays;
import java.util.List;

public class Play {
    static int[] points = {0,0};
    public static int[] play(GameUI ui,int startPlayer,Trump trump,Player[] players, List<Card> used,int[] hands,int pairHolder,int[] pairTeam) {
        for (int j = 0; j < 8; j++) {
            int winner = startPlayer;
            char currentSuite = 'N';
            Card[] cards = new Card[4];
            boolean rev = trump.getReverse();
            try {
                for (int i = 0; i < 4; i++) {
                    int currentPlayer = (startPlayer + i) % 4;
                    if (trump.isSeventhCard() && trump.checkHidden()
                            && currentPlayer == trump.getBidderIndex()
                            && players[currentPlayer].handSize() == 1) {
                        trump.setReverse(false);
                        trump.openTrump();
                    }
                    Card winningCard = (i > 0) ? cards[winner] : null;
                    cards[currentPlayer] = players[currentPlayer].useCard(ui,currentSuite, trump, rev, cards, startPlayer, i, used, winningCard);
                    if (cards[currentPlayer] == trump) {
                        trump.setReverse(false);
                        trump.openTrump();
                        cards[currentPlayer] = players[currentPlayer].useCard(ui,trump.getSuite(), trump, rev, cards, startPlayer, i, used, winningCard);
                    }
                    if (currentPlayer == pairHolder && pairTeam[0] == -1
                            && cards[currentPlayer].getSuite() == trump.getSuite()) {
                        int prio = cards[currentPlayer].getPriority();
                        if (prio == 3 || prio == 2) {
                            if (trump.checkHidden()) {
                                pairHolder = -1;
                            } else {
                                pairTeam[0] = currentPlayer % 2;
                                ui.sendPairMsg(players[currentPlayer], trump.getSuite());
                            }
                        }
                    }
                    if (i > 0) winner = Decider.selectWinner(cards, winner, currentPlayer, trump);
                    else currentSuite = cards[startPlayer].getSuite();
                }
            } finally {
                trump.setReverse(rev);
            }
            hands[winner % 2]++;
            for (int i = 0; i < 4; i++) {
                used.add(cards[i]);
                points[winner % 2] += cards[i].getPoint();
            }
            ui.sendWinMsg(players[winner]);
            startPlayer = winner;
        }
        int[] temp = Arrays.copyOf(points,2);
        points[0] = points[1] = 0;
        return temp;
    }

    public static boolean playSingleHand(GameUI ui, int singlePlayer, boolean reverse, Player[] players, List<Card> used) {
        Trump noTrump = new Trump('J', reverse);
        noTrump.openTrump();
        int partner = (singlePlayer + 2) % 4;
        int startPlayer = singlePlayer;

        for (int j = 0; j < 8; j++) {
            int winner = startPlayer;
            char currentSuite = 'N';
            Card[] cards = new Card[4];
            int playedCount = 0;

            for (int i = 0; i < 4; i++) {
                int currentPlayer = (startPlayer + i) % 4;
                if (currentPlayer == partner) continue;

                Card winningCard = (playedCount > 0) ? cards[winner] : null;
                cards[currentPlayer] = players[currentPlayer].useCard(
                        ui, currentSuite, noTrump, reverse, cards, startPlayer, playedCount, used, winningCard);
                if (playedCount == 0) {
                    currentSuite = cards[currentPlayer].getSuite();
                    winner = currentPlayer;
                } else {
                    winner = Decider.selectWinner(cards, winner, currentPlayer, noTrump);
                }
                playedCount++;
            }

            for (int i = 0; i < 4; i++) {
                if (cards[i] != null) used.add(cards[i]);
            }
            ui.sendWinMsg(players[winner]);

            if (winner != singlePlayer) {
                return false;
            }
            startPlayer = winner;
        }
        return true;
    }
}
