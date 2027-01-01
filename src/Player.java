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
    private static boolean isForbiddenTrump(Card c, Trump trump, Card winningCard) {
        if (c.getSuite() != trump.getSuite()) return false;
        if (!trump.getReverse()) {
            return c.getPriority() < winningCard.getPriority();
        } else {
            return c.getPriority() > winningCard.getPriority();
        }
    }
    private boolean hasPlayableSuite(char suite, Card lockedCard) {
        for (Card c : hand) {
            if (c != lockedCard && c.getSuite() == suite) {
                return true;
            }
        }
        return false;
    }
    boolean[] getLegalMoves(char firstPlay, Trump trump, Card winningCard) {
        Card lockedCard = trump.getLockedCard();
        boolean noMatch = (firstPlay != 'N') && !hasPlayableSuite(firstPlay, lockedCard);
        boolean restrictTrump = !trump.checkHidden()
                && !trump.isNoTrump()
                && winningCard != null
                && winningCard.getSuite() == trump.getSuite()
                && firstPlay != trump.getSuite()
                && noMatch;
        if (restrictTrump) {
            boolean hasLegalNonForbidden = false;
            for (Card c : hand) {
                if (c != lockedCard && !isForbiddenTrump(c, trump, winningCard)) {
                    hasLegalNonForbidden = true;
                    break;
                }
            }
            if (!hasLegalNonForbidden) {
                restrictTrump = false;
            }
        }
        boolean[] legal = new boolean[hand.size()];
        for (int i = 0; i < hand.size(); i++) {
            Card c = hand.get(i);
            legal[i] = c != lockedCard
                    && (firstPlay == 'N' || noMatch || c.getSuite() == firstPlay)
                    && (!restrictTrump || !isForbiddenTrump(c, trump, winningCard));
        }
        return legal;
    }
    boolean canOpenTrump(char firstPlay, Trump trump) {
        if (!trump.checkHidden() || firstPlay == 'N') return false;
        return !hasPlayableSuite(firstPlay, trump.getLockedCard());
    }
    Card useCard(GameUI ui, char currSuite, Trump trump, boolean rev, Card[] cards, int startPlayer, int i, List<Card> used, Card winningCard) {
        boolean[] legalMoves = getLegalMoves(currSuite, trump, winningCard);
        boolean openTrumpAllowed = canOpenTrump(currSuite, trump);
        int k = ui.chooseOption(hand, legalMoves, openTrumpAllowed, trump, name, rev, cards, startPlayer, i, used);
        if (k == 8) return trump;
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
