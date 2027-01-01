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
    public Trump setTrump() {
        return TerminalHandler.setTrump(hand,name);
    }
    void deal(List<Card> cards) {
        List<Card> Top4 = cards.subList(0,4);
        hand.addAll(Top4);
        Top4.clear();
    }
    Card useCard(char currSuite, Trump trump,boolean rev,Card[] cards,int startPlayer,int i,List<Card> used) {
        int k = TerminalHandler.chooseOption(hand,currSuite,trump,name,rev,cards,startPlayer,i,used);
        if(k == 8) return trump;
        return hand.remove(k);
    }
    void handClear(List<Card> cards) {
        cards.addAll(hand);
        hand.clear();
    }
    int bid(int start) {
        return TerminalHandler.retrieveBid(start,hand,name);
    }
}
