public class Decider {
    static boolean compare(Card card1, Card card2, Trump trump) {
        if(card1.getSuite() == card2.getSuite()) {
            if(trump.checkHidden() || !trump.getReverse()) {
                return card1.getPriority() > card2.getPriority();
            }
            else {
                return card1.getPriority() < card2.getPriority();
            }
        }
        else if (trump.checkHidden() || card1.getSuite() == trump.getSuite()) {
            return true;
        }
        else {
            return card2.getSuite() != trump.getSuite();
        }
    }
    public static int selectWinner(Card[] cards, int winner, int currPlayer, Trump trump) {
        return compare(cards[winner],cards[currPlayer],trump)?winner:currPlayer;
    }
}
