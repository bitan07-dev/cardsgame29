public class Play {
    static int[] points = {0,0};
    public static int[] play(int playsLeft,int startPlayer,Trump trump,Player[] players) {
        if(playsLeft < 1) {
            return points;
        }
        Card[] cards = new Card[4];
        for (int i = 0; i < 4; i++) {
            int currentPlayer = (startPlayer+i)%4;
            cards[currentPlayer] = players[currentPlayer].useCard();
        }
        for(int i = 0; i < 4; i++) {

        }
        return play(playsLeft-1,winner,trump,players);
    }
}
