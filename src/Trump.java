public class Trump extends Card {
    private boolean reverse;
    private boolean hidden;
    Trump(char suite, boolean reverse) {
        super(suite);
        this.reverse = reverse;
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
}
