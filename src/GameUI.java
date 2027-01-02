import java.util.List;

public interface GameUI {
    boolean askContinue();

    String retrieveName(int playerIndex);

    int retrieveBid(int minBid, List<Card> hand, String name);

    Trump setTrump(List<Card> hand, String name);

    boolean askDouble(int nextStake, List<Card> hand, String name, int bid);

    int askSingleHand(List<Card> hand, String name);

    int chooseOption(List<Card> hand, boolean[] legalMoves, boolean canOpenTrump, Trump trump, String name,
                     boolean rev, Card[] cards, int startPlayer, int n, List<Card> used);

    void sendAllPlayersPassedMsg();

    void sendInvalidRoundMsg();

    void sendNoTrumpSuiteCancelMsg(Player bidder, boolean isSeventhCard);

    void sendTrumpNeverOpenedMsg();

    void sendSeventhCardPublicMsg(Player bidder);

    void sendSeventhCardMsg(Player bidder, Card seventhCard);

    void sendWinMsg(Player winner);

    void sendPairMsg(Player player, char trumpSuite);

    void sendEndMsg(boolean win, int bidders, int target, int[] points, int[] scores, Player[] players);

    void sendSingleHandEndMsg(boolean win, boolean reverse, Player singlePlayer, int[] scores, Player[] players);

    void sendGameOverMsg(int winningTeam, int[] scores, Player[] players, int roundsPlayed);
}
