public class Bidder {
    static final int startingBid = 16;
    static final int endingBid = 28;

    private static int getValidBid(GameUI ui, Player player, int minBid) {
        while (true) {
            int v = player.bid(ui,minBid);
            if (v == 0 || (v >= minBid && v <= endingBid)) {
                return v;
            }
        }
    }

    static int[] bidding(GameUI ui, Player[] players, int currentRound) {
        int holder = currentRound % 4;
        int bid = 0;
        int challenger = -1;
        int next = (holder + 1) % 4;
        boolean[] out = new boolean[4];
        int left = 4;

        while (left > 1) {
            if (challenger == -1) {
                while (out[next] || next == holder) next = (next + 1) % 4;
                challenger = next;
                next = (next + 1) % 4;
            }

            if (bid == 0) {
                int v = getValidBid(ui,players[holder], startingBid);
                if (v == 0) {
                    out[holder] = true;
                    left--;
                    holder = challenger;
                    challenger = -1;
                } else {
                    bid = v;
                    if (bid == endingBid) break;
                }
                continue;
            }

            int c = getValidBid(ui,players[challenger], bid + 1);
            if (c == 0) {
                out[challenger] = true;
                left--;
                challenger = -1;
                continue;
            }
            bid = c;

            int h = getValidBid(ui,players[holder], bid);
            if (h == 0) {
                out[holder] = true;
                left--;
                holder = challenger;
                challenger = -1;
            } else {
                bid = h;
            }

            if (bid == endingBid) break;
        }

        if (bid == 0) {
            int v = getValidBid(ui,players[holder], startingBid);
            if (v == 0) {
                return new int[] {0, -1};
            }
            bid = v;
        }

        return new int[] {bid, holder};
    }
}