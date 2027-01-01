import java.util.ArrayList;
import java.util.List;

public class Player {
    private final String name;
    private final List<Card> hand;
    Player(String name){
        this.name = name;
        hand = new ArrayList<>();
    }
    public String getName() {
        return name;
    }
    public Trump setTrump(GameUI ui) {
        return ui.setTrump(hand,name);
    }
    boolean isInvalidHand() {
        int points = 0, jacks = 0;
        char firstSuite = hand.getFirst().getSuite();
        boolean sameSuite = true;
        for (Card c : hand) {
            points += c.getPoint();
            if (c.getPriority() == 7) jacks++; // J has priority 7
            if (c.getSuite() != firstSuite) sameSuite = false;
        }
        return points == 0 || jacks == 4 || sameSuite;
    }
    void deal(List<Card> cards) {
        List<Card> Top4 = cards.subList(0,4);
        hand.addAll(Top4);
        Top4.clear();
    }
    Card useCard(GameUI ui, char currSuite, Trump trump,boolean rev,Card[] cards,int startPlayer,int i,List<Card> used,Card winningCard) {
        int k = ui.chooseOption(hand,currSuite,trump,name,rev,cards,startPlayer,i,used,winningCard);
        if(k == 8) return trump;
        return hand.remove(k);
    }
    void handClear(List<Card> cards) {
        cards.addAll(hand);
        hand.clear();
    }
    int bid(GameUI ui, int start) {
        return ui.retrieveBid(start,hand,name);
    }
    boolean askDouble(GameUI ui, int nextStake, int bid) {
        return ui.askDouble(nextStake, hand, name, bid);
    }
    int askSingleHand(GameUI ui) {
        return ui.askSingleHand(hand, name);
    }
    boolean hasPair(char trumpSuite) {
        boolean hasK = false, hasQ = false;
        for (Card c : hand) {
            if (c.getSuite() == trumpSuite) {
                if (c.getPriority() == 3) hasK = true; // K
                if (c.getPriority() == 2) hasQ = true; // Q
            }
        }
        return hasK && hasQ;
    }
    Card getCard(int index) {
        return hand.get(index);
    }
    int handSize() {
        return hand.size();
    }
    int countSuite(char suite) {
        int count = 0;
        for (Card c : hand) {
            if (c.getSuite() == suite) {
                count++;
            }
        }
        return count;
    }
}
