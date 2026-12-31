import java.util.ArrayList;
import java.util.List;

public class Player {
    private final String name;
    private List<Card> hand;
    Player(String name){
        this.name = name;
        hand = new ArrayList<>();
    }
    public String getName() {
        return name;
    }
    public Trump setTrump() {
        return TerminalHandler.setTrump();
    }
    void deal(List<Card> cards) {
        List<Card> Top4 = cards.subList(0,4);
        hand.addAll(Top4);
        Top4.clear();
    }
    Card useCard(List<Card> cards) {
        TerminalHandler.chooseOption(cards);
    }
    void handClear(List<Card> cards) {
        cards.addAll(hand);
        hand.clear();
    }
    int bid(int start) {
        return TerminalHandler.retrieveBid(start,hand);
    }
}
