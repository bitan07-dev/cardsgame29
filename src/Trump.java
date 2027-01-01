public class Trump extends Card {
    private boolean reverse;
    private boolean hidden;
    private final boolean seventhCard;
    private Card seventhCardRef;
    private int bidderIndex = -1;

    Trump(char suite, boolean reverse) {
        super(suite);
        this.seventhCard = (suite == '7');
        this.reverse = !this.seventhCard && reverse;
        this.hidden = true;
    }

    void setReverse(boolean reverse) {
        this.reverse = reverse;
    }

    boolean checkHidden() {
        return hidden;
    }

    void openTrump() {
        hidden = false;
    }

    boolean getReverse() {
        return reverse;
    }

    boolean isNoTrump() {
        return getSuite() == 'J';
    }

    boolean isSeventhCard() {
        return seventhCard;
    }

    void setSeventhCard(Card card, int bidderIndex) {
        this.seventhCardRef = card;
        this.bidderIndex = bidderIndex;
    }

    Card getLockedCard() {
        return (seventhCard && hidden) ? seventhCardRef : null;
    }

    int getBidderIndex() {
        return bidderIndex;
    }

    @Override
    public char getSuite() {
        return seventhCardRef != null ? seventhCardRef.getSuite() : super.getSuite();
    }
}
