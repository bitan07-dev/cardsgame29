import java.util.Arrays;
import java.util.List;

public class Play {
    static int[] points = {0,0};
    public static int[] play(int playsLeft,int startPlayer,Trump trump,Player[] players, List<Card> used,int[] hands) {
        if(playsLeft < 1) {
            int[] temp = Arrays.copyOf(points,2);
            points[0] = points[1] = 0;
            return temp;
        }
        int winner = startPlayer;
        char currentSuite = 'N';
        Card[] cards = new Card[4];
        boolean rev = trump.getReverse();
        try {
            for (int i = 0; i < 4; i++) {
                int currentPlayer = (startPlayer+i)%4;
                cards[currentPlayer] = players[currentPlayer].useCard(currentSuite,trump,rev,cards,startPlayer,i,used);
                if(cards[currentPlayer] == trump) {
                    trump.setReverse(false);
                    trump.openTrump();
                    cards[currentPlayer] = players[currentPlayer].useCard(trump.getSuite(),trump,rev,cards,startPlayer,i,used);
                }
                if(i > 0) winner = Decider.selectWinner(cards,winner,currentPlayer,trump);
                else currentSuite = cards[startPlayer].getSuite();
            }
        }
        finally {
            trump.setReverse(rev);
        }
        hands[winner%2]++;
        for(int i = 0; i < 4; i++) {
            used.add(cards[i]);
            points[winner%2] += cards[i].getPoint();
        }
        TerminalHandler.sendWinMsg(players[winner]);
        return play(playsLeft-1,winner,trump,players,used,hands);
    }
}
